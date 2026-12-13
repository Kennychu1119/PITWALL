"use client";
import { Activity, ArrowDownRight, ArrowUpRight, Clock3, Gauge, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { useRacePresentation } from "./race-presentation";
import { gapTrendLabel } from "@/simulation/engine/strategy-telemetry";

const seconds = (ms: number) => `${(ms / 1000).toFixed(3)} s`;
const signedSeconds = (ms: number) => `${ms > 0 ? "+" : ""}${(ms / 1000).toFixed(3)} s`;

function RecordedTrend({ points, label, color = "#b9ef60" }: { points: readonly { atUs: number; value: number }[]; label: string; color?: string }) {
  if (!points.length) return <span className="impact-unavailable">No recorded samples yet.</span>;
  const minX = points[0].atUs;
  const maxX = points.at(-1)!.atUs;
  const values = points.map((point) => point.value);
  const minY = Math.min(...values);
  const maxY = Math.max(...values);
  const coordinates = points.map((point, index) => ({
    x: maxX === minX ? 96 : 8 + (point.atUs - minX) / (maxX - minX) * 176,
    y: maxY === minY ? 30 : 51 - (point.value - minY) / (maxY - minY) * 42,
    index,
  }));
  return <svg className="impact-trend" viewBox="0 0 192 60" role="img" aria-label={label} preserveAspectRatio="none">
    <path d="M8 52 H184" stroke="#3d4a41" strokeWidth="1" fill="none" />
    {coordinates.length > 1 && <polyline points={coordinates.map((point) => `${point.x},${point.y}`).join(" ")} fill="none" stroke={color} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />}
    {coordinates.map((point) => <circle key={point.index} cx={point.x} cy={point.y} r="2.6" fill={color} />)}
  </svg>;
}

function Metric({ label, children, note }: { label: string; children: ReactNode; note?: string }) {
  return <div className="impact-metric"><span>{label}</span><strong>{children}</strong>{note && <small>{note}</small>}</div>;
}

export function EngineStrategyImpact({ historical = false }: { historical?: boolean } = {}) {
  const { snapshot, commandTargetId, mode } = useRacePresentation();
  const driver = snapshot.runningOrder.find((item) => item.driverId === commandTargetId)!;
  const telemetry = snapshot.telemetryByDriver[driver.driverId];
  const pace = telemetry.paceImpacts.at(-1);
  const pit = telemetry.pits.filter((item) => item.returnAt).at(-1);
  const nextLap = pace ? telemetry.laps.find((lap) => lap.atUs > pace.event.atUs) : null;
  const lastGap = telemetry.gapSamples.at(-1);
  const aheadName = (id: string) => snapshot.runningOrder.find((item) => item.driverId === id)?.abbreviation ?? id;
  const gapSegments = mode === "engineer" ? telemetry.gapSegments.slice(-3) : telemetry.gapSegments.slice(-1);
  const recentLaps = telemetry.laps.slice(-5);
  const recentAge = telemetry.laps.slice(-5);
  const shortTermExplanation = !pace ? null
    : pace.lapTimeDeltaMs < 0 && pace.afterWearLapsPerLap > pace.beforeWearLapsPerLap
      ? `${pace.event.to} made the instantaneous model pace quicker and raised wear per lap-equivalent distance.`
      : pace.lapTimeDeltaMs > 0 && pace.afterWearLapsPerLap < pace.beforeWearLapsPerLap
        ? `${pace.event.to} reduced modeled tyre wear while slowing instantaneous model pace.`
        : "The model recorded this pace change under the same tyre and wear conditions.";

  return <section className="panel engine-impact" data-sim-tick={snapshot.tick} data-command-target={driver.driverId} aria-label={`${driver.name} strategy impact`}>
    <div className="panel-heading"><h2><Activity size={16} /> STRATEGY IMPACT <span className="subtle-badge">{driver.abbreviation}</span></h2><span className="tiny">ENGINE EVENTS · FICTIONAL MODEL</span></div>
    <div className="impact-intro"><div><span className="eyebrow">{historical ? "RECORDED STRATEGY EFFECTS" : "WHAT YOUR CALL CHANGED"}</span><h3>See the consequence.</h3></div><p>Instantaneous model values and completed laps are shown separately. Position and gaps also depend on other cars.</p></div>
    <div className="impact-cards">
      <article className="impact-card"><div className="impact-card-title"><Gauge size={16} /><span>LATEST CONFIRMED PACE CALL</span></div>
        <div className="impact-command" style={{ display: pace ? undefined : "none" }}><strong>{pace?.event.from ?? ""}</strong><span>→</span><strong>{pace?.event.to ?? ""}</strong><small>{pace ? `T${pace.event.tick}` : ""}</small></div>
        <div className="impact-stat-row" style={{ display: pace ? undefined : "none" }}><Metric label="MODEL PACE AT EXECUTION" note="same compound and wear">{pace ? `${seconds(pace.event.beforeLapTimeMs)} → ${seconds(pace.event.afterLapTimeMs)}` : "—"}</Metric><Metric label="CHANGE / LAP-EQUIVALENT" note="instantaneous model value"><span className={pace && pace.lapTimeDeltaMs < 0 ? "impact-good" : "impact-warn"}><ArrowDownRight size={13} style={{ display: pace && pace.lapTimeDeltaMs < 0 ? undefined : "none" }} /><ArrowUpRight size={13} style={{ display: pace && pace.lapTimeDeltaMs >= 0 ? undefined : "none" }} />{pace ? signedSeconds(pace.lapTimeDeltaMs) : "—"}</span></Metric></div>
        <div className="impact-wear" style={{ display: pace ? undefined : "none" }}><span>MODELLED WEAR / LAP-EQUIVALENT</span><strong>{pace ? `${pace.beforeWearLapsPerLap.toFixed(2)} → ${pace.afterWearLapsPerLap.toFixed(2)}` : "—"}</strong></div>
        <p className="impact-explanation" style={{ display: pace ? undefined : "none" }}>{shortTermExplanation}</p><small className="impact-actual" style={{ display: pace ? undefined : "none" }}>{nextLap ? `Next actual completed lap: L${nextLap.lap} · ${(nextLap.durationUs / 1_000_000).toFixed(3)} s. It may include time before this mid-lap call, subsequent wear and pit travel.` : "Actual completed lap after this call: awaiting finish-line crossing."}</small>
        <p className="impact-empty" style={{ display: pace ? "none" : undefined }}>No confirmed pace change yet. The current modeled effective pace is {seconds(telemetry.model.effectiveLapTimeMs)}; an actual lap appears after the finish line.</p>
      </article>
      <article className="impact-card"><div className="impact-card-title"><Wrench size={16} /><span>LATEST COMPLETED STOP</span></div>
        {pit ? <><div className="impact-command"><strong>L{pit.fit.lap}</strong><span>{pit.fit.from.toUpperCase()} → {pit.fit.to.toUpperCase()}</span><small>T{pit.fit.tick}</small></div>
          <div className="impact-stat-row"><Metric label="OLD SET AGE" note="distance at tyre fitting">{pit.oldTyreAgeLaps.toFixed(2)} laps</Metric><Metric label="RECORDED SERVICE" note="service start → tyre fitted">{pit.serviceDurationUs === null ? "Unavailable" : `${(pit.serviceDurationUs / 1_000_000).toFixed(3)} s`}</Metric></div>
          <div className="impact-stat-row"><Metric label="CLASSIFICATION AT TICKS" note="commit → back on track">{pit.positionAtCommitTick && pit.positionAtReturnTick ? `P${pit.positionAtCommitTick} → P${pit.positionAtReturnTick}` : "Unavailable"}</Metric><Metric label="ACTUAL PIT LAP" note="completed line-to-line lap">{pit.pitLapTimeUs === null ? "Awaiting lap" : `${(pit.pitLapTimeUs / 1_000_000).toFixed(3)} s`}</Metric></div>
          <p className="impact-explanation">Fresh {pit.fit.to.toUpperCase()} tyres changed modeled effective pace from {seconds(pit.fit.beforeLapTimeMs)} to {seconds(pit.fit.afterLapTimeMs)} at fitting. Other cars continued racing during the stop.</p>
          <small className="impact-actual">Counterfactual total pit loss: unavailable. Service time is separate from pit-lane travel.</small>
        </> : <p className="impact-empty">No completed stop for {driver.abbreviation}. A pit summary appears only after the engine records tyre fitting.</p>}
      </article>
    </div>
    <div className="impact-trends"><div className="impact-trend-card"><div className="impact-trend-heading"><span>ACTUAL COMPLETED LAPS</span><strong>{recentLaps.length ? `${(recentLaps.at(-1)!.durationUs / 1_000_000).toFixed(3)} S` : "—"}</strong></div><RecordedTrend points={recentLaps.map((lap) => ({ atUs: lap.atUs, value: lap.durationUs }))} label={`Recorded completed lap times for ${driver.abbreviation}`} /><small>{recentLaps.length ? recentLaps.map((lap) => `L${lap.lap} ${(lap.durationUs / 1_000_000).toFixed(3)}`).join(" · ") : "No lap completed yet."}</small></div>
      <div className="impact-trend-card"><div className="impact-trend-heading"><span>GAP TO CAR AHEAD</span><strong>{lastGap ? gapTrendLabel(lastGap.gap) : "—"}</strong></div>
        {gapSegments.length ? gapSegments.map((segment, index) => <div className="impact-gap-segment" key={`${segment.aheadDriverId}-${index}`}><small>AHEAD: {aheadName(segment.aheadDriverId)} · gate sampled, approximate</small><RecordedTrend points={segment.samples.map((sample) => ({ atUs: sample.atUs, value: sample.gap.kind === "time" ? sample.gap.deltaUs : 0 }))} label={`Approximate gate gap to ${aheadName(segment.aheadDriverId)}; ${segment.samples.length} recorded samples`} color="#98c5b6" /></div>) : <span className="impact-unavailable">{lastGap?.gap.kind === "leader" ? "Leading; no car ahead." : "No valid common gate sample yet."}</span>}
        <small>{lastGap?.gap.kind === "unavailable" ? "Current gap unavailable; older segments are historical." : lastGap?.gap.kind === "laps" ? "Current car ahead is at least one lap away." : "Lines stop when the car ahead changes or a sample becomes unavailable."}</small>
      </div>
      <div className="impact-trend-card"><div className="impact-trend-heading"><span>TYRE AGE AT LAP LINE</span><strong>{driver.tyreAgeLaps.toFixed(1)} LAPS NOW</strong></div><div className="impact-age-series">{recentAge.length ? recentAge.map((lap) => <div key={lap.lap} title={`Lap ${lap.lap}: ${lap.compound}, ${telemetry.lapAgeLaps[lap.lap].toFixed(2)} tyre-age laps`}><span style={{ height: `${Math.max(5, Math.min(100, telemetry.lapAgeLaps[lap.lap] / Math.max(1, telemetry.model.wearLimitLaps) * 100))}%` }} /><small>L{lap.lap}</small></div>) : <span className="impact-unavailable">Awaiting a completed lap.</span>}</div><small>Recorded at finish-line crossings; a tyre fitting resets age.</small></div>
    </div>
    {mode === "engineer" && <div className="impact-engineer"><div className="impact-engineer-title"><Clock3 size={14} /> MODEL & EVENT READOUT</div><div className="impact-engineer-grid"><span>Baseline <b>{seconds(telemetry.model.baselineLapTimeMs)}</b></span><span>Compound offset <b>{signedSeconds(telemetry.model.compoundOffsetMs)}</b></span><span>Degradation penalty <b>+{seconds(telemetry.model.degradationPenaltyMs)}</b></span><span>Pace offset <b>{signedSeconds(telemetry.model.paceOffsetMs)}</b></span><span>Current modeled pace <b>{seconds(telemetry.model.effectiveLapTimeMs)}</b></span><span>Current wear / lap-equivalent <b>{telemetry.model.wearLapsPerLap.toFixed(3)}</b></span><span>Compound wear factor <b>{telemetry.model.compoundWearSensitivityPpm} ppm</b></span><span>Pace wear factor <b>{telemetry.model.paceWearMultiplierPpm} ppm</b></span><span>Degradation slope <b>{telemetry.model.degradationMsPerWearLap} ms / wear lap</b></span><span>Recent sector <b>{telemetry.sectors.length ? `${(telemetry.sectors.at(-1)!.durationUs / 1_000_000).toFixed(3)} s · gate ${telemetry.sectors.at(-1)!.gateIndex + 1}` : "—"}</b></span><span>Entry → return <b>{pit?.entryToReturnUs === null || !pit ? "Unavailable" : `${(pit.entryToReturnUs / 1_000_000).toFixed(3)} s`}</b></span><span>Last pace event <b>{pace ? `T${pace.event.tick} · ${(pace.event.atUs / 1_000_000).toFixed(1)} s` : "—"}</b></span></div><p>All values are fictional model parameters or recorded simulation events. Effective pace is a state calculation, not a forecast of the next completed lap.</p></div>}
  </section>;
}
