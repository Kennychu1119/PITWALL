"use client";
import { TeamPitComparison } from "./team-pit-comparison";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, FlaskConical } from "lucide-react";
import type { PaceMode, TyreCompound } from "@/domain/simulation";
import type { StrategyEvent, StrategyScenario } from "@/domain/strategy";
import { rosterFor } from "@/data/rosters/registry";
import { circuitGeometry } from "@/data/circuits/registry";
import { configureRaceScenario } from "@/simulation/runtime/pre-race";
import { advanceComparisonRun, combineStrategyOutcomes, finishComparisonRun, sampledGapLabel, startComparisonRun,
  type ComparisonRun, type StrategyComparison, type StrategyOutcome } from "@/simulation/strategy-lab/compare-strategies";
import { defaultStrategyPlan, validateStrategyPlan, type StrategyPlan } from "@/simulation/strategy-lab/strategy-plan";
import { createComparisonConfig, parseComparisonConfig, stableJson, type ComparisonConfig } from "@/simulation/strategy-lab/comparison-config";
import { cumulativeCheckpoints } from "@/simulation/strategy-lab/cumulative-analysis";
import { getClassification } from "@/simulation/engine/selectors";
import { useEngineRace } from "./engine-race-provider";
import { EnginePreparationNotice } from "./engine-pre-race";

const PACES: readonly PaceMode[] = ["PUSH", "BALANCED", "MANAGE"];
const COMPOUNDS: readonly TyreCompound[] = ["soft", "medium", "hard"];
const seconds = (microseconds: number) => `${(microseconds / 1_000_000).toFixed(3)} s`;

export function EngineStrategyLab() {
  const { lifecycle, scenario, setup } = useEngineRace();
  const configured = useMemo(() => lifecycle === "READY" ? configureRaceScenario(scenario, setup) : scenario,
    [lifecycle, scenario, setup]);
  if (lifecycle === "PREPARING") return <EnginePreparationNotice page="Strategy Lab" />;
  return <ComparisonWorkspace key={stableJson(configured)} sourceScenario={configured} />;
}

function ComparisonWorkspace({ sourceScenario }: { sourceScenario: StrategyScenario }) {
  const { mode, snapshot } = useEngineRace();
  const [imported, setImported] = useState<ReturnType<typeof parseComparisonConfig> | null>(null);
  const [importRevision, setImportRevision] = useState(0);
  const [json, setJson] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const scenario = imported?.scenario ?? sourceScenario;
  const controlled = scenario.entries.filter((entry) => entry.teamId === scenario.controlledTeamId);
  const [chosenId, setChosenId] = useState(controlled[0]?.driverId ?? "");
  const driverId = controlled.some((entry) => entry.driverId === chosenId) ? chosenId : controlled[0]?.driverId ?? "";
  const entry = controlled.find((candidate) => candidate.driverId === driverId)!;
  return (
    <div className="comparison-page" data-live-sim-tick={snapshot.tick}>
      <div className="page-heading"><div><div className="eyebrow">DETERMINISTIC WHAT-IF / FICTIONAL MODEL</div><h1>Strategy Lab<span className="heading-dot">.</span></h1>
        <p>Run two complete races from the same grid. Only the selected driver&apos;s plan changes.</p></div>
        <span className="outlined-badge"><FlaskConical size={15} /> ENGINE COMPARISON</span></div>
      <div className="lab-banner"><div><span className="eyebrow">{circuitGeometry(scenario.circuit).label} / {scenario.version} / SEED {scenario.seed}</span>
        <h2>What if you made a different call?</h2><p>Independent replays use the configured race from tick zero. Your live race remains untouched.</p></div>
        <span className="lab-lap">{scenario.raceLaps}<span>LAPS</span></span></div>
      {scenario.raceControlModel && <p className="notice">Both alternatives share the same {scenario.raceControlModel.mode.toLowerCase()} external event manifest · event seed {scenario.raceControlModel.eventSeed} · {scenario.raceControlModel.manifest.length} scheduled cautions. Opponent responses and restart crossing times can differ with race state.</p>}
      {scenario.dynamicModel && <p className="notice">V7 reliability inputs are shared across A and B, with event seed {scenario.dynamicModel.seed}. Vehicle location, eligibility and hazard responses may differ. DNF results have no finish-time delta.</p>}
      {scenario.sharedPitModel && <TeamPitComparison key={stableJson(scenario)} scenario={scenario} />}
      <div className="comparison-context panel"><div><span className="comparison-kicker">COMPARE DRIVER</span><select aria-label="Compare managed driver" value={driverId}
        onChange={(event) => setChosenId(event.target.value)}>{controlled.map((driver) => {
          const label = rosterFor(scenario.roster).drivers.find((item) => item.driverId === driver.driverId);
          return <option key={driver.driverId} value={driver.driverId}>{label?.abbreviation ?? driver.driverId} · {label?.name ?? driver.driverId}</option>;
        })}</select></div><div><span className="comparison-kicker">STARTING TYRE</span><strong>{entry.startingCompound.toUpperCase()}</strong></div>
        <div><span className="comparison-kicker">CONFIGURATION</span><strong>{scenario.raceLaps} laps · {scenario.controlledTeamId.replace("team-", "").toUpperCase()}</strong></div>
        <p>{imported ? "Imported replay configuration · isolated from live Race Control." : "Race format, managed team and starting tyres come from pre-race setup. To change them, use New Race in Historical Race Control."}</p></div>
      <details className="panel comparison-transfer"><summary>Import a reproducible comparison</summary><p>Paste a PITWALL comparison JSON. Only registered scenario versions and validated plans are accepted. Importing never changes your live race.</p>
        <label>Comparison JSON<textarea aria-label="Import comparison JSON" maxLength={32768} value={json} onChange={(event) => setJson(event.target.value)} /></label>
        <div className="comparison-actions"><button className="text-button" type="button" onClick={() => {
          try { const next = parseComparisonConfig(json); setImported(next); setImportRevision((revision) => revision + 1); setChosenId(next.config.driverId); setImportError(null); }
          catch (cause) { setImportError(cause instanceof Error ? cause.message : "Invalid JSON"); }
        }}>Load isolated configuration</button>{imported && <button className="text-button" type="button" onClick={() => setImported(null)}>Use live race configuration</button>}</div>
        {importError && <p className="comparison-error" role="alert">{importError}</p>}</details>
      <ComparisonEditor key={`${stableJson(scenario)}:${driverId}:${importRevision}:${imported ? stableJson(imported.config) : "live-config"}`}
        scenario={scenario} driverId={driverId} mode={mode} initialPlans={imported?.config.driverId === driverId ? imported.config : undefined} />
      <div className="lab-disclaimer"><p><strong>Simplified fictional simulation output.</strong><br />Same engine, seed and opponent rules in both runs. Rivals may react differently to the changed race state. No win probability or real-world accuracy claim.</p>
        <Link href="/race-control/historical" className="primary-button">Return to Historical Race Control <ArrowRight size={16} /></Link></div>
    </div>
  );
}

function ComparisonEditor({ scenario, driverId, mode, initialPlans }: { scenario: StrategyScenario; driverId: string; mode: "explore" | "engineer"; initialPlans?: ComparisonConfig }) {
  const [a, setA] = useState<StrategyPlan>(() => initialPlans?.a ?? defaultStrategyPlan(driverId, scenario.raceLaps, Math.round(scenario.raceLaps * .28)));
  const [b, setB] = useState<StrategyPlan>(() => initialPlans?.b ?? defaultStrategyPlan(driverId, scenario.raceLaps, Math.round(scenario.raceLaps * .56)));
  const [exportJson, setExportJson] = useState<string | null>(null);
  const [comparison, setComparison] = useState<StrategyComparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    generation.current += 1;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setProgress(null);
  }, []);
  useEffect(() => () => {
    generation.current += 1;
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const run = () => {
    cancel(); setComparison(null); setError(null);
    try {
      validateStrategyPlan(a, scenario);
      validateStrategyPlan(b, scenario);
      if (a.driverId !== b.driverId) throw new Error("Both plans must target the same managed driver");
      const first = startComparisonRun(scenario, a);
      const second = startComparisonRun(scenario, b);
      const token = ++generation.current;
      setProgress("Running Strategy A · 0%");
      let current: ComparisonRun = first;
      let firstOutcome: StrategyOutcome | null = null;
      const batch = () => {
        if (token !== generation.current) return;
        try {
          if (current.state.tick >= scenario.raceLaps * 2_000) throw new Error("Comparison exceeded tick safety limit");
          current = advanceComparisonRun(current, 32);
          if (current.state.status === "completed") {
            const outcome = finishComparisonRun(current);
            if (firstOutcome === null) {
              firstOutcome = outcome;
              current = second;
              setProgress("Running Strategy B · 0%");
            } else {
              setComparison(combineStrategyOutcomes(firstOutcome, outcome));
              setProgress(null);
              timer.current = null;
              return;
            }
          } else if (current.state.tick % 320 < 32) {
            const pct = Math.min(99, Math.floor(current.state.drivers.find((driver) => driver.driverId === driverId)!.totalProgressUnits
              / (scenario.raceLaps * scenario.lapUnits) * 100));
            setProgress(`Running Strategy ${firstOutcome ? "B" : "A"} · ${pct}%`);
          }
          timer.current = setTimeout(batch, 0);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Comparison failed");
          setProgress(null);
          timer.current = null;
        }
      };
      timer.current = setTimeout(batch, 0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invalid strategy plan");
    }
  };
  const edit = (setter: (plan: StrategyPlan) => void, next: StrategyPlan) => {
    cancel(); setComparison(null); setExportJson(null); setError(null); setter(next);
  };
  return <>
    <div className="comparison-plans">
      <PlanCard label="A" plan={a} raceLaps={scenario.raceLaps} startingCompound={scenario.entries.find((entry) => entry.driverId === driverId)!.startingCompound} onChange={(next) => edit(setA, next)} />
      <PlanCard label="B" plan={b} raceLaps={scenario.raceLaps} startingCompound={scenario.entries.find((entry) => entry.driverId === driverId)!.startingCompound} onChange={(next) => edit(setB, next)} />
    </div>
    <div className="comparison-actions"><button className="primary-button" type="button" onClick={run} disabled={progress !== null}>Run both race simulations <ArrowRight size={15} /></button>
      {progress && <><span role="status">{progress}</span><button className="text-button" type="button" onClick={cancel}>Cancel comparison</button></>}
      <button className="text-button" type="button" onClick={() => {
        try { setExportJson(stableJson(createComparisonConfig(scenario, a, b))); setError(null); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Export failed"); }
      }}>Export configuration</button>
      {error && <span className="comparison-error" role="alert">{error}</span>}</div>
    {exportJson && <details className="panel comparison-transfer" open><summary>Replay configuration · JSON v1 / plans v2</summary><p>Exact initial conditions and plans; no results, secrets or live race state. Import this JSON to replay with the registered model version.</p>
      <textarea aria-label="Exported comparison JSON" readOnly value={exportJson} />
      <button type="button" className="text-button" onClick={() => {
        const url = URL.createObjectURL(new Blob([exportJson], { type: "application/json" }));
        const link = document.createElement("a"); link.href = url; link.download = "pitwall-comparison-v1.json"; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      }}>Download JSON</button></details>}
    {comparison && <ComparisonResults comparison={comparison} mode={mode} />}
  </>;
}

function PlanCard({ label, plan, raceLaps, startingCompound, onChange }: { label: string; plan: StrategyPlan; raceLaps: number; startingCompound: TyreCompound; onChange: (next: StrategyPlan) => void }) {
  return <article className="panel comparison-plan" aria-label={`Strategy ${label} editor`}><div className="plan-top"><span>STRATEGY {label}</span><span>UP TO TWO STOPS</span></div>
    <h2>Plan {label}</h2><p>From the configured grid and starting compound.</p>
    <label>Starting pace<select value={plan.startingPace} onChange={(event) => onChange({ ...plan, startingPace: event.target.value as PaceMode })}>
      {PACES.map((pace) => <option key={pace} value={pace}>{pace}</option>)}</select></label>
    <label>Planned stops<select aria-label={`Strategy ${label} stop count`} value={plan.pitStops.length} onChange={(event) => {
      const count = Number(event.target.value);
      const stops = plan.pitStops.slice(0, count);
      while (stops.length < count) stops.push({ targetDriverId: plan.driverId,
        lap: Math.min(raceLaps - 1, Math.max((stops.at(-1)?.lap ?? 0) + 1, Math.round(raceLaps * (stops.length ? .68 : .4)))), compound: stops.length ? "medium" : "hard" });
      onChange({ ...plan, pitStops: stops });
    }}><option value="0">No stop</option><option value="1">One planned stop</option><option value="2">Two planned stops</option></select></label>
    {plan.pitStops.map((stop, index) => <div className="comparison-inline" key={index}><label>Stop {index + 1} · pit on lap<input aria-label={`Strategy ${label} stop ${index + 1} lap`} type="number" min="1" max={raceLaps - 1} value={stop.lap}
      onChange={(event) => onChange({ ...plan, pitStops: plan.pitStops.map((item, at) => at === index ? { ...item, lap: Number(event.target.value) } : item) })} /></label>
      <label>Fit tyre<select aria-label={`Strategy ${label} stop ${index + 1} tyre`} value={stop.compound} onChange={(event) => onChange({ ...plan,
        pitStops: plan.pitStops.map((item, at) => at === index ? { ...item, compound: event.target.value as TyreCompound } : item) })}>
        {COMPOUNDS.map((compound) => <option key={compound} value={compound}>{compound.toUpperCase()}</option>)}</select></label></div>)}
    <StintTimeline plan={plan} raceLaps={raceLaps} startingCompound={startingCompound} />
    <div className="comparison-changes"><div><span>PACE CHANGES</span><button type="button" className="text-button" onClick={() => {
      const used = new Set(plan.paceChanges.map((change) => change.lap));
      const lap = Array.from({ length: raceLaps - 1 }, (_, index) => index + 2).find((candidate) => !used.has(candidate));
      if (lap) onChange({ ...plan, paceChanges: [...plan.paceChanges, { lap, pace: "MANAGE" }] });
    }}>+ Add lap</button></div>
      {plan.paceChanges.map((change, index) => <div className="comparison-change" key={index}><label>Lap<input aria-label={`Pace change ${index + 1} lap`} type="number" min="2" max={raceLaps} value={change.lap}
        onChange={(event) => onChange({ ...plan, paceChanges: plan.paceChanges.map((item, at) => at === index ? { ...item, lap: Number(event.target.value) } : item) })} /></label>
        <label>Mode<select aria-label={`Pace change ${index + 1} mode`} value={change.pace} onChange={(event) => onChange({ ...plan,
          paceChanges: plan.paceChanges.map((item, at) => at === index ? { ...item, pace: event.target.value as PaceMode } : item) })}>
          {PACES.map((pace) => <option key={pace} value={pace}>{pace}</option>)}</select></label>
        <button type="button" aria-label={`Remove pace change ${index + 1}`} className="text-button" onClick={() => onChange({ ...plan,
          paceChanges: plan.paceChanges.filter((_, at) => at !== index) })}>Remove</button></div>)}
    </div>
  </article>;
}

function StintTimeline({ plan, raceLaps, startingCompound }: { plan: StrategyPlan; raceLaps: number; startingCompound: TyreCompound }) {
  const bounds = [0, ...plan.pitStops.map((stop) => stop.lap), raceLaps];
  const compounds = [startingCompound, ...plan.pitStops.map((stop) => stop.compound)];
  const valid = bounds.every((lap, index) => Number.isSafeInteger(lap) && (index === 0 || lap > bounds[index - 1]));
  return <div className="comparison-stints"><span className="comparison-kicker">PLANNED TYRE STINTS</span>
    {valid ? <div className="stint-track" role="img" aria-label={`Planned compounds: ${compounds.join(" then ")}; stops ${plan.pitStops.map((stop) => `lap ${stop.lap}`).join(", ") || "none"}`}>
      {compounds.map((compound, index) => <div className={`stint-segment stint-${compound}`} key={index} style={{ flexGrow: bounds[index + 1] - bounds[index] }}><strong>{compound[0].toUpperCase()}</strong></div>)}
    </div> : <p role="alert">Use unique pit laps in ascending order, before the final lap.</p>}
    <p>Start {startingCompound.toUpperCase()}{plan.pitStops.map((stop) => ` → L${stop.lap} ${stop.compound.toUpperCase()}`).join("")} · finish L{raceLaps}</p>
    <p>Lap-based plan, not elapsed time. “Pit on L N” means service within your driver&apos;s Nth lap.</p>
  </div>;
}

function CumulativeAnalysis({ comparison }: { comparison: StrategyComparison }) {
  const checkpoints = cumulativeCheckpoints(comparison);
  const valid = !comparison.a.issues.length && !comparison.b.issues.length;
  const lastPit = checkpoints.findLast((point) => (point.aPit || point.bPit) && point.deltaUs !== null);
  const finish = checkpoints.at(-1);
  const recoveredUs = lastPit?.deltaUs !== null && lastPit?.deltaUs !== undefined && finish?.deltaUs !== null && finish?.deltaUs !== undefined
    ? lastPit.deltaUs - finish.deltaUs : null;
  const extent = Math.max(1_000_000, ...checkpoints.map((point) => Math.abs(point.deltaUs ?? 0))) * 1.1;
  const x = (lap: number) => 42 + (lap - 1) / Math.max(1, comparison.a.state.scenario.raceLaps - 1) * 648;
  const y = (delta: number) => 92 - delta / extent * 62;
  return <div className="panel comparison-telemetry"><span className="comparison-kicker">SAME DRIVER · SAME COMPLETED LAP</span><h3>Cumulative time difference</h3>
    <p>B − A at each actual finish-line crossing. Below zero means B arrived sooner. This compares two simulated alternatives, not an on-track gap.</p>
    {valid && lastPit && finish && finish.lap > lastPit.lap && recoveredUs !== null && <p className="comparison-checkpoint-note">From the last pit checkpoint L{lastPit.lap} to L{finish.lap}, B {recoveredUs >= 0 ? "recovered" : "lost"} <strong>{seconds(Math.abs(recoveredUs))}</strong> relative to A. This is the recorded elapsed-time change across that interval, not an isolated tyre-effect estimate.</p>}
    {valid && <div className="comparison-chart-viewport" tabIndex={0} role="region" aria-label="Scrollable cumulative chart"><svg className="comparison-chart" viewBox="0 0 730 190" role="img" aria-label="Cumulative elapsed time difference B minus A at matching completed laps">
      <line x1="42" x2="690" y1="92" y2="92" stroke="#7b8b73" strokeDasharray="3 5" />
      <text x="6" y="32" fill="#91a88c" fontSize="10">+{(extent / 1e6).toFixed(1)}</text><text x="6" y="95" fill="#91a88c" fontSize="10">0 s</text><text x="6" y="158" fill="#91a88c" fontSize="10">−{(extent / 1e6).toFixed(1)}</text>
      {checkpoints.map((point, index) => {
        const previous = checkpoints[index - 1];
        return point.deltaUs === null ? null : <g key={point.lap}>
          {previous?.deltaUs !== null && previous?.deltaUs !== undefined && <line x1={x(previous.lap)} y1={y(previous.deltaUs)} x2={x(point.lap)} y2={y(point.deltaUs)} stroke="#b9de78" strokeWidth="2" />}
          {(point.aPit || point.bPit) && <text x={x(point.lap)} y="16" fill="#a3b696" fontSize="9" textAnchor="middle">{point.aPit ? "A" : ""}{point.bPit ? "B" : ""} PIT</text>}
          <circle cx={x(point.lap)} cy={y(point.deltaUs)} r="3" fill="#b9de78"><title>{`L${point.lap}: A ${seconds(point.aElapsedUs!)} / B ${seconds(point.bElapsedUs!)} / B−A ${seconds(point.deltaUs)}`}</title></circle>
        </g>;
      })}<text x="42" y="180" fill="#91a88c" fontSize="10">L1</text><text x="668" y="180" fill="#91a88c" fontSize="10">L{comparison.a.state.scenario.raceLaps}</text>
    </svg></div>}
    {!valid && <p>Comparison delta withheld: planned actions did not execute as specified.</p>}
    <details className="comparison-detail"><summary>Inspect cumulative checkpoints</summary><div className="comparison-table-wrap"><table><thead><tr><th>Own lap</th><th>A elapsed</th><th>B elapsed</th><th>B − A</th><th>Actual stops</th></tr></thead><tbody>
      {checkpoints.map((point) => <tr key={point.lap}><td>L{point.lap}</td><td>{point.aElapsedUs === null ? "Not completed" : seconds(point.aElapsedUs)}</td><td>{point.bElapsedUs === null ? "Not completed" : seconds(point.bElapsedUs)}</td><td>{!valid || point.deltaUs === null ? "Not comparable" : seconds(point.deltaUs)}</td><td>{[point.aPit ? "A pit" : "", point.bPit ? "B pit" : ""].filter(Boolean).join(" · ") || "—"}</td></tr>)}
    </tbody></table></div></details><p>Missing laps are never extrapolated. Pit-related line crossings use the engine&apos;s recorded timestamp, including travel and service time.</p>
  </div>;
}

function LapChart({ a, b }: { a: StrategyOutcome; b: StrategyOutcome }) {
  const all = [...a.laps, ...b.laps].map((lap) => lap.durationUs);
  if (!all.length) return <p>No completed laps. Retired drivers have no fabricated lap samples.</p>;
  const low = Math.min(...all) - 500_000;
  const high = Math.max(...all) + 500_000;
  const x = (lap: number) => 34 + (lap - 1) / Math.max(1, a.state.scenario.raceLaps - 1) * 666;
  const y = (duration: number) => 148 - (duration - low) / (high - low) * 118;
  return <svg className="comparison-chart" viewBox="0 0 730 190" role="img" aria-label="Actual completed lap times for Strategy A and B">
    {[0, 1, 2].map((index) => <g key={index}><line x1="34" x2="700" y1={30 + index * 59} y2={30 + index * 59} stroke="#354235" strokeDasharray="3 5" />
      <text x="5" y={34 + index * 59} fill="#81947c" fontSize="9">{((high - (high - low) * index / 2) / 1e6).toFixed(1)}</text></g>)}
    {([[a, "#b9de78"], [b, "#7faac4"]] as const).map(([outcome, color]) => <g key={color}>
      <polyline fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" points={outcome.laps.map((lap) => `${x(lap.lap)},${y(lap.durationUs)}`).join(" ")} />
      {outcome.laps.map((lap) => <circle key={lap.lap} cx={x(lap.lap)} cy={y(lap.durationUs)} r="2.8" fill={color}><title>{`L${lap.lap} · ${seconds(lap.durationUs)} · ${lap.compound} · ${lap.paceMode}`}</title></circle>)}
      {outcome.pitLaps.map((lap) => <line key={`pit-${lap}`} x1={x(lap)} x2={x(lap)} y1="18" y2="158" stroke={color} strokeDasharray="3 4" opacity=".42" />)}
    </g>)}
    <text x="34" y="179" fill="#81947c" fontSize="9">L1</text><text x="668" y="179" fill="#81947c" fontSize="9">L{a.state.scenario.raceLaps}</text>
  </svg>;
}

function ComparisonResults({ comparison, mode }: { comparison: StrategyComparison; mode: "explore" | "engineer" }) {
  const { a, b } = comparison;
  const valid = !a.issues.length && !b.issues.length;
  const delta = comparison.timeDeltaUs;
  const position = comparison.positionDelta === 0 ? "the same finishing position" :
    `${Math.abs(comparison.positionDelta)} position${Math.abs(comparison.positionDelta) === 1 ? "" : "s"} ${comparison.positionDelta < 0 ? "higher" : "lower"}`;
  return <section className="comparison-results" aria-live="polite">
    <div className="comparison-result-head"><div><span className="comparison-kicker">TWO COMPLETED ENGINE REPLAYS</span><h2>Race outcome comparison</h2>
      <p>Modeled from the same scenario version, seed, grid and starting tyres. Neither plan was sent to the live race.</p></div>
      <span className="outlined-badge">{valid ? "PLANS VERIFIED" : "PLAN DISCREPANCY"}</span></div>
    {!valid && <div className="comparison-error" role="alert">{[...a.issues.map((issue) => `A: ${issue}`), ...b.issues.map((issue) => `B: ${issue}`)].join(" · ")}<br />Outcome difference is withheld because a planned action did not execute as specified.</div>}
    <div className="comparison-outcomes"><OutcomeCard label="A" outcome={a} /><OutcomeCard label="B" outcome={b} /></div>
    {valid && <div className="comparison-delta panel"><span>STRATEGY B RELATIVE TO A</span><strong>{delta === null ? "Time not comparable" : `${delta >= 0 ? "+" : "−"}${seconds(Math.abs(delta))}`}</strong>
      <p>{delta === null ? "A driver did not finish or completed a different distance; no comparable finish-time delta is available." :
        comparison.positionDelta === 0 ? "Both plans finished in the same position." : `B finished ${position} than A.`}</p></div>}
    <div className="comparison-explanation panel"><span className="comparison-kicker">READING THE TRADE-OFF</span><p>
      {a.pitLaps.length || b.pitLaps.length ? `A stopped ${a.pitLaps.map((lap) => `on L${lap}`).join(", ") || "not at all"}; B stopped ${b.pitLaps.map((lap) => `on L${lap}`).join(", ") || "not at all"}. ` : "Neither plan made a stop. "}
      {a.plan.startingPace !== b.plan.startingPace || JSON.stringify(a.plan.paceChanges) !== JSON.stringify(b.plan.paceChanges)
        ? "Pace choices also changed modeled short-term speed and tyre wear. " : "Both plans used the same pace schedule. "}
      The recorded lap times below include pit travel and service where applicable. Rivals can respond to race state, so this is a scenario comparison rather than proof of a universal best strategy.</p></div>
    <div className="panel comparison-telemetry"><div className="comparison-result-head"><div><span className="comparison-kicker">RECORDED FINISH-LINE CROSSINGS</span><h3>Lap time trace</h3></div><div className="comparison-legend"><span><i className="comparison-a" /> A</span><span><i className="comparison-b" /> B</span></div></div>
      <div className="comparison-chart-viewport" tabIndex={0} role="region" aria-label="Scrollable lap-time chart"><LapChart a={a} b={b} /></div><p>Each point is an actual completed lap. Dashed markers identify pit laps. No synthetic chart points. On narrow screens, scroll the chart or inspect the lap table.</p></div>
    <CumulativeAnalysis comparison={comparison} />
    <div className="comparison-outcomes"><DetailCard label="A" outcome={a} mode={mode} /><DetailCard label="B" outcome={b} mode={mode} /></div>
    <details className="panel comparison-detail"><summary>Final classification · both simulated races</summary><div className="comparison-outcomes">{([a, b] as const).map((outcome, index) => <div key={index}><span className="comparison-kicker">STRATEGY {index === 0 ? "A" : "B"}</span>{getClassification(outcome.state).map((row) => <div className="comparison-event-row" key={row.driverId}><span>P{row.position} · {rosterFor(outcome.state.scenario.roster).drivers.find((driver) => driver.driverId === row.driverId)?.abbreviation ?? row.driverId}</span><strong>{row.completedLaps} laps · {row.finishAtUs === null ? "DNF" : seconds(row.finishAtUs)}</strong></div>)}</div>)}</div></details>
    {mode === "engineer" && <div className="panel comparison-provenance"><span className="comparison-kicker">REPLAY CONFIGURATION</span><p>Scenario {a.scenarioId} v{a.scenarioVersion} · {a.modelVersion} · seed {a.seed} · 100 ms fixed tick · plan schema v{a.plan.schemaVersion}</p>
      <p>Performance source: {a.performanceProvenance.source} ({a.performanceProvenance.version}). Parameters are fictional and uncalibrated.</p></div>}
  </section>;
}

function OutcomeCard({ label, outcome }: { label: string; outcome: StrategyOutcome }) {
  return <article className="panel comparison-outcome"><span className="comparison-kicker">STRATEGY {label} · SIMULATED RESULT</span><div><strong>P{outcome.position}</strong><span>{outcome.finishAtUs === null ? "DNF" : seconds(outcome.finishAtUs)}</span></div>
    <p>{outcome.completedLaps} completed laps · {outcome.pitLaps.length} stop{outcome.pitLaps.length === 1 ? "" : "s"} · {outcome.pitLaps.map((lap) => `pit L${lap}`).join(", ") || "no pit"}</p></article>;
}

function DetailCard({ label, outcome, mode }: { label: string; outcome: StrategyOutcome; mode: "explore" | "engineer" }) {
  const events = outcome.state.strategyEvents.filter((event): event is Extract<StrategyEvent, { type: "pace-applied" }> =>
    event.driverId === outcome.plan.driverId && event.type === "pace-applied");
  return <details className="panel comparison-detail" open={mode === "engineer"}><summary>Strategy {label} · lap and tyre record</summary>
    <div className="comparison-event-row"><span>Tyres</span><strong>{outcome.startingCompound.toUpperCase()} {outcome.tyreFittings.map((fit) => `→ ${fit.to.toUpperCase()} L${fit.lap}`).join(" ")}</strong></div>
    {outcome.tyreFittings.map((fit) => <div className="comparison-event-row" key={fit.tick}><span>Service · L{fit.lap}</span><strong>{fit.from.toUpperCase()} → {fit.to.toUpperCase()} · tick {fit.tick}</strong></div>)}
    {outcome.stopExecutions.map((stop) => <div className="comparison-event-row" key={stop.commandId}><span>Plan stop {stop.stopIndex + 1} · {stop.status.toUpperCase()}</span><strong>L{stop.plannedLap} → {stop.actualFit ? `L${stop.actualFit.lap}` : "not fitted"} · issued {stop.issuedTick ?? "—"} / effective {stop.effectiveTick ?? "—"}</strong></div>)}
    {events.map((event) => <div className="comparison-event-row" key={event.commandId}><span>Pace · tick {event.tick}</span><strong>{event.from} → {event.to} · {(event.beforeLapTimeMs / 1000).toFixed(3)} → {(event.afterLapTimeMs / 1000).toFixed(3)} s/lap modeled</strong></div>)}
    <div className="comparison-table-wrap"><table><thead><tr><th>Lap</th><th>Actual time</th><th>Tyre at line</th><th>Pace at line</th><th>Tyre age</th><th>Wear</th><th>Modeled degradation at line</th><th>Position at tick end / gate gap</th></tr></thead><tbody>
      {outcome.laps.map((lap) => {
        const metric = outcome.lapMetrics.find((item) => item.lap === lap.lap)!;
        const gap = outcome.gapSamples.findLast((item) => item.tick === lap.tick);
        const changes = outcome.positionChanges.filter((item) => item.tick <= lap.tick);
        const initial = outcome.state.scenario.entries.find((entry) => entry.driverId === outcome.plan.driverId)!.gridPosition;
        const position = changes.at(-1)?.to ?? initial;
        const ahead = gap?.aheadDriverId ? rosterFor(outcome.state.scenario.roster).drivers.find((driver) => driver.driverId === gap.aheadDriverId)?.abbreviation ?? gap.aheadDriverId : "";
        return <tr key={lap.lap}><td>L{lap.lap}</td><td>{seconds(lap.durationUs)}</td><td>{lap.compound.toUpperCase()}{outcome.pitLaps.includes(lap.lap) ? " · PIT" : ""}</td><td>{lap.paceMode}</td>
          <td>{metric.tyreAgeLapsAtLine.toFixed(2)} laps</td><td>{metric.tyreWearLapsAtLine.toFixed(2)} eq. laps</td>
          <td>+{(metric.modeledDegradationMsAtLine / 1000).toFixed(3)} s/lap</td><td>P{position} · {gap ? `${sampledGapLabel(gap.gap)}${ahead ? ` to ${ahead}` : ""}` : "gate unavailable"}</td></tr>;
      })}</tbody></table></div>
    {mode === "engineer" && <p className="comparison-meta">{outcome.commandLog.filter((command) => command.source === "player").map((command) =>
      `${command.id}: issued ${command.issuedTick}, effective ${command.effectiveTick}`).join(" · ")}. Gate gaps are approximate or unavailable; position changes are recorded engine events.</p>}
  </details>;
}
