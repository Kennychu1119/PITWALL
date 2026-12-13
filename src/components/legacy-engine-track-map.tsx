"use client";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { Maximize2, Minimize2, Minus, Move, Navigation, Plus, RotateCcw } from "lucide-react";
import { useRacePresentation } from "./race-presentation";
import { BELLARA_TRACK_PATH as trackPath } from "@/animation/bellara-track-geometry";
import { BELLARA_FINISH_DISTANCE, BELLARA_BRANCH, BELLARA_MERGE, BELLARA_PIT_PATH, BELLARA_TEAM_BOXES, FULL_GRID_BOXES } from "@/animation/bellara-pit-layout";
import { projectPitVisual, type PitVisualProjection } from "@/animation/engine-pit-position";
import { getDriverVisualPosition } from "@/animation/engine-visual-position";
import { DEFAULT_TRACK_CAMERA, markerLabelOffset, panTrackCamera, trackCameraTransform, zoomTrackCamera, type TrackCamera } from "@/animation/track-camera";
import { layoutTrackLabels } from "@/animation/track-label-layout";
import { nextSnapshotBlend, snapshotBlendAlpha, type SnapshotBlend } from "@/animation/snapshot-blend";
import type { SnapshotDriver } from "@/simulation/runtime/race-snapshot";

const SNAPSHOT_BLEND_MS = 200;
const subscribeHydration = () => () => {};
const clientHydrated = () => true;
const serverHydrated = () => false;

function compoundLetter(driver: SnapshotDriver) {
  return driver.compound === "soft" ? "S" : driver.compound === "medium" ? "M" : "H";
}

function statusText(driver: SnapshotDriver, visual: PitVisualProjection) {
  if (visual.tyreChange) return `${visual.tyreChange.to.toUpperCase()} FITTED`;
  return visual.indicator ? `${visual.indicator} · ${compoundLetter(driver)}` : null;
}

/** Draws engine distance on the illustration. The drawing cannot affect physics. */
export function LegacyEngineTrackMap({ hero = false, battleId = null, autoBattle = false, onAutoBattle, onOverview, focusDriverIds, historical = false }: {
  historical?: boolean; focusDriverIds?: readonly string[]; hero?: boolean; battleId?: string | null; autoBattle?: boolean; onAutoBattle?: () => void; onOverview?: () => void;
}) {
  const { snapshot, playing, selectDriver } = useRacePresentation();
  // The illustrated track can be prerendered. Its live markers mount only after
  // hydration, so an already changing race cannot hydrate stale SVG title nodes.
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated);
  const pathRef = useRef<SVGPathElement>(null);
  const markerRefs = useRef<Record<string, SVGGElement | null>>({});
  const previousSnapshotRef = useRef<typeof snapshot | null>(null);
  const drawnProgressRef = useRef<Record<string, number>>({});
  const blendsRef = useRef<Record<string, SnapshotBlend>>({});
  const cameraLayerRef = useRef<SVGGElement>(null);
  const renderedCameraRef = useRef<TrackCamera>(DEFAULT_TRACK_CAMERA);
  const battleLockRef = useRef<{ id: string; tick: number } | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; camera: TrackCamera } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [camera, setCamera] = useState<TrackCamera>(DEFAULT_TRACK_CAMERA);
  const yellowRef = useRef<SVGPathElement>(null);
  const [panEnabled, setPanEnabled] = useState(false);
  const visuals = useMemo(() => new Map(snapshot.runningOrder.map((driver) => [
    driver.driverId,
    projectPitVisual(driver, snapshot.lapUnits, snapshot.pitModel, snapshot.simulationTimeMs),
  ])), [snapshot]);
  useLayoutEffect(() => {
    if (!hydrated) return;
    const path = pathRef.current;
    if (!path) return;
    const previous = previousSnapshotRef.current;
    const forwardTick = playing && previous !== null && snapshot.tick > previous.tick;
    const geometry = { length: path.getTotalLength(), pointAtDistance: (distance: number) => {
      const point = path.getPointAtLength(distance);
      return { x: point.x, y: point.y };
    } };
    if (yellowRef.current) {
      const zone = snapshot.yellowZone;
      yellowRef.current.setAttribute("d", zone ? Array.from({ length: 65 }, (_, i) => {
        const point = geometry.pointAtDistance((BELLARA_FINISH_DISTANCE + (zone.from + (zone.to - zone.from) * i / 64) / snapshot.lapUnits * geometry.length) % geometry.length);
        return `${i ? "L" : "M"} ${point.x} ${point.y}`;
      }).join(" ") : "");
    }
    const previousDrivers = new Map(previous?.runningOrder.map((driver) => [driver.driverId, driver]));
    const startedAt = performance.now();
    const available = snapshot.competition.battles;
    const locked = available.find(b => b.id === battleLockRef.current?.id);
    if (autoBattle && !locked && (!battleLockRef.current || snapshot.tick - battleLockRef.current.tick > 80)) {
      battleLockRef.current = available[0] ? { id: available[0].id, tick: snapshot.tick } : null;
    }
    const battle = available.find(b => b.id === (battleId ?? (autoBattle ? battleLockRef.current?.id : null)));
    const focusIds = focusDriverIds ?? (battle ? [battle.attackerId, battle.defenderId, ...(battle.thirdDriverId ? [battle.thirdDriverId] : [])] : []);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const driver of snapshot.runningOrder) {
      blendsRef.current[driver.driverId] = nextSnapshotBlend(blendsRef.current[driver.driverId],
        driver.progressSubunits, drawnProgressRef.current[driver.driverId], startedAt, forwardTick);
    }
    let frame = 0;
    const draw = (now: number) => {
      // Wall time only interpolates between two immutable engine snapshots.
      // It never advances pit phases or determines tyre changes or results.
      let unfinished = false;
      const samples = snapshot.runningOrder.map((driver) => {
        const blend = blendsRef.current[driver.driverId];
        const alpha = snapshotBlendAlpha(blend, now, SNAPSHOT_BLEND_MS);
        unfinished ||= alpha < 1;
        return { driver, point: getDriverVisualPosition(previousDrivers.get(driver.driverId) ?? null,
          driver, snapshot.lapUnits, snapshot.pitModel, geometry, alpha, blend.from) };
      });
      const labels = layoutTrackLabels(samples.map(({ driver, point }) => ({ driverId: driver.driverId,
        gridPosition: driver.gridPosition, x: point.x, y: point.y })));
      const focus = samples.filter(({ driver }) => focusIds.includes(driver.driverId));
      const targetCamera = focus.length ? { zoom: 1.65,
        panX: (345 - focus.reduce((sum, s) => sum + s.point.x, 0) / focus.length) * 1.65,
        panY: (170 - focus.reduce((sum, s) => sum + s.point.y, 0) / focus.length) * 1.65 } : camera;
      const oldCamera = renderedCameraRef.current;
      const amount = !playing || reducedMotion ? 1 : 0.2;
      const shownCamera = { zoom: oldCamera.zoom + (targetCamera.zoom - oldCamera.zoom) * amount,
        panX: oldCamera.panX + (targetCamera.panX - oldCamera.panX) * amount,
        panY: oldCamera.panY + (targetCamera.panY - oldCamera.panY) * amount };
      renderedCameraRef.current = shownCamera;
      cameraLayerRef.current?.setAttribute("transform", trackCameraTransform(shownCamera));
      unfinished ||= Math.abs(shownCamera.panX - targetCamera.panX) + Math.abs(shownCamera.panY - targetCamera.panY) + Math.abs(shownCamera.zoom - targetCamera.zoom) > .05;
      for (const { driver, point } of samples) {
        const marker = markerRefs.current[driver.driverId];
        if (!marker) continue;
        marker.setAttribute("transform", `translate(${point.x} ${point.y})`);
        marker.classList.toggle("engine-marker-pit", point.route === "pit");
        marker.classList.toggle("engine-marker-service", point.segment === "service");
        marker.classList.toggle("engine-marker-battle", focusIds.includes(driver.driverId));
        marker.setAttribute("data-pit-phase", driver.pitPhase);
        marker.setAttribute("opacity", driver.status === "retired" ? "0.35" : "1");
        marker.setAttribute("data-race-status", driver.status);
        marker.setAttribute("data-visual-route", point.route);
        marker.setAttribute("data-visual-segment", point.segment ?? "main");
        const status = marker.querySelector<SVGTextElement>(".engine-pit-status text");
        if (status && driver.status === "retired") status.textContent = "DNF";
        else if (status && driver.pitPhase === "PIT_SERVICE") {
          status.textContent = point.segment === "service" ? `SERVICE · ${compoundLetter(driver)}`
            : `PIT · ${compoundLetter(driver)}`;
        }
        marker.setAttribute("data-route-distance", point.routeDistance.toFixed(3));
        marker.setAttribute("data-progress-subunits", String(point.progressSubunits));
        const label = labels.get(driver.driverId)!;
        const labelOffset = { x: label.x - point.x, y: label.y - point.y };
        marker.querySelector<SVGGElement>(".engine-marker-label")?.setAttribute("transform", `translate(${labelOffset.x} ${labelOffset.y})`);
        marker.querySelector<SVGPathElement>(".engine-marker-leader")?.setAttribute("d",
          `M ${Math.sign(labelOffset.x) * 7} ${Math.sign(labelOffset.y) * 6} L ${labelOffset.x - Math.sign(labelOffset.x) * 17} ${labelOffset.y}`);
        drawnProgressRef.current[driver.driverId] = point.progressSubunits;
      }
      if (unfinished) frame = requestAnimationFrame(draw);
    };
    draw(startedAt);
    previousSnapshotRef.current = snapshot;
    return () => cancelAnimationFrame(frame);
  }, [hydrated, playing, snapshot, visuals, camera, autoBattle, battleId, focusDriverIds]);

  const pitDrivers = snapshot.runningOrder.filter((driver) => visuals.get(driver.driverId)?.indicator);
  const routePitDrivers = snapshot.runningOrder.filter((driver) => visuals.get(driver.driverId)?.route === "pit");
  const markerOrder = hydrated ? [...snapshot.runningOrder.filter((driver) => driver.driverId !== snapshot.selectedDriverId),
    ...snapshot.runningOrder.filter((driver) => driver.driverId === snapshot.selectedDriverId)] : [];

  function pointerPosition(event: ReactPointerEvent<SVGSVGElement>) {
    const inverse = event.currentTarget.getScreenCTM()?.inverse();
    return inverse ? new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse) : null;
  }
  function beginPan(event: ReactPointerEvent<SVGSVGElement>) {
    if (!panEnabled || (event.target instanceof Element && event.target.closest(".engine-car-marker"))) return;
    const point = pointerPosition(event);
    if (!point) return;
    dragRef.current = { pointerId: event.pointerId, x: point.x, y: point.y, camera };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function movePan(event: ReactPointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = pointerPosition(event);
    if (point) setCamera(panTrackCamera(drag.camera, point.x - drag.x, point.y - drag.y));
  }
  function endPan(event: ReactPointerEvent<SVGSVGElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  return (
    <section className={`panel track-panel engine-track-panel ${expanded ? "track-expanded" : ""} ${hero ? "hero-track" : ""}`} data-sim-tick={snapshot.tick} aria-label={`Fictional circuit map at simulation tick ${snapshot.tick}`}>
      <div className="panel-heading"><h2><span className="status-dot" /> CIRCUIT MONITOR</h2><div className="panel-tools">
        <span>{snapshot.phase === "completed" ? "FINISHED" : playing ? "LIVE SIMULATION" : "SIMULATION PAUSED"}</span>
        <button className="icon-button" onClick={() => setExpanded(!expanded)} aria-label={expanded ? "Collapse circuit map" : "Expand circuit map"}>
          {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </div></div>
      <div className="engine-monitor-heading"><div><span>{historical ? "HISTORICAL POSITION MAP" : "LIVE POSITION MAP"} / FICTIONAL CIRCUIT</span><strong>Autodromo di Bellara</strong></div>
        <div className="engine-monitor-lap"><span>LEADER LAP</span><strong>{String(snapshot.leaderLap).padStart(2, "0")}<small> / {snapshot.raceLaps}</small></strong></div>
      </div>
      <div className="map-canvas">
        <svg viewBox="100 35 490 260" role="group" tabIndex={panEnabled ? 0 : undefined}
          className={panEnabled ? "map-pan-enabled" : ""}
          aria-label={`${snapshot.runningOrder.length} fictional driver markers derived from authoritative simulated progress; ${panEnabled ? "drag or use arrow keys to pan" : "use camera controls to zoom"}`}
          onPointerDown={beginPan} onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan}
          onKeyDown={(event) => {
            if (!panEnabled) return;
            const steps: Record<string, readonly [number, number]> = { ArrowLeft: [16, 0], ArrowRight: [-16, 0], ArrowUp: [0, 16], ArrowDown: [0, -16] };
            const step = steps[event.key];
            if (step) { event.preventDefault(); setCamera((current) => panTrackCamera(current, step[0], step[1])); }
          }}>
          <defs>
            <pattern id="engine-map-grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M 20 0 H 0 V 20" stroke="#24333b" strokeWidth=".5" fill="none" /><circle cx="0" cy="0" r=".8" fill="#43534b" /></pattern>
            <radialGradient id="engine-map-ambient"><stop stopColor="#18272b" /><stop offset="1" stopColor="#090f14" /></radialGradient>
            <linearGradient id="engine-asphalt" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#424e51" /><stop offset="1" stopColor="#313b3e" /></linearGradient>
            <pattern id="engine-finish-checker" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#d9e2dc" /><path d="M 0 0 H 3 V 3 H 0 Z M 3 3 H 6 V 6 H 3 Z" fill="#202927" /></pattern>
            <filter id="engine-track-halo" x="-35%" y="-35%" width="170%" height="170%"><feGaussianBlur stdDeviation="7" /></filter>
            <filter id="engine-marker-glow" x="-160%" y="-160%" width="420%" height="420%"><feGaussianBlur stdDeviation="4" /></filter>
          </defs>
          <rect x="100" y="35" width="490" height="260" fill="url(#engine-map-ambient)" />
          <rect x="100" y="35" width="490" height="260" fill="url(#engine-map-grid)" opacity=".45" />
          <g ref={cameraLayerRef} className="engine-camera-layer" transform={trackCameraTransform(camera)}>
            <text className="engine-map-watermark" x="345" y="177" textAnchor="middle">BELLARA</text>
            <text className="engine-map-submark" x="345" y="190" textAnchor="middle">AUTODROMO / RACE CONTROL</text>
            <path d={trackPath} stroke="#b0d1bb" strokeWidth="38" opacity=".12" filter="url(#engine-track-halo)" fill="none" strokeLinejoin="round" />
            <path d={trackPath} stroke="#03080b" strokeWidth="35" fill="none" strokeLinejoin="round" />
            <path d={trackPath} stroke="#84928d" strokeWidth="29" fill="none" strokeLinejoin="round" />
            <path d={trackPath} stroke="#1a252a" strokeWidth="27" fill="none" strokeLinejoin="round" />
            <path ref={pathRef} d={trackPath} stroke="url(#engine-asphalt)" strokeWidth="24" fill="none" strokeLinejoin="round" />
            <path d={trackPath} stroke="#b0bab5" strokeWidth="1" strokeDasharray="5 9" strokeLinecap="round" opacity=".55" fill="none" />
            <path ref={yellowRef} stroke="#e9c65b" strokeWidth="24" opacity=".4" fill="none" aria-label="Active local yellow zone" />
            <path d={BELLARA_PIT_PATH} stroke="#07100f" strokeWidth="22" fill="none" strokeLinejoin="round" />
            <path d={BELLARA_PIT_PATH} stroke="#748b78" strokeWidth="17" fill="none" strokeLinejoin="round" />
            <path d={BELLARA_PIT_PATH} stroke="#26352e" strokeWidth="14" fill="none" strokeLinejoin="round" />
            <path d={BELLARA_PIT_PATH} stroke={routePitDrivers.length ? "#c6daaa" : "#8ea695"} strokeWidth=".9" strokeDasharray="5 7" opacity=".74" fill="none" />
            {(snapshot.runningOrder.some(d => d.teamId.startsWith("entrant-")) ? FULL_GRID_BOXES : BELLARA_TEAM_BOXES).map((box) => <g key={box.teamId} className="engine-team-box">
              <rect x={box.x - (box.teamId.startsWith("entrant-") ? 2.2 : 4.2)} y="211" width={box.teamId.startsWith("entrant-") ? 4.4 : 8.4} height="17" rx="1" />
              <path d={`M ${box.x} 228 L ${box.x} 237`} />
              <text x={box.x} y="222" textAnchor="middle">{box.label}</text>
            </g>)}
            <path d={`M ${BELLARA_BRANCH.x - 3} ${BELLARA_BRANCH.y - 8} L ${BELLARA_BRANCH.x} ${BELLARA_BRANCH.y} M ${BELLARA_MERGE.x} ${BELLARA_MERGE.y - 10} L ${BELLARA_MERGE.x} ${BELLARA_MERGE.y}`} stroke="#d4e7bc" strokeWidth="1.2" fill="none" />
            <rect x="340" y="252" width="8" height="26" fill="url(#engine-finish-checker)" stroke="#d5ddd6" strokeWidth=".5" />
            <path d="m 400 261 4 4 -4 4 m 5 -8 4 4 -4 4" fill="none" stroke="#d4ded5" strokeWidth="1" opacity=".7" />
            <g fill="#9aaea6" fontSize="7" fontFamily="monospace" letterSpacing="1"><text x="493" y="108">S2</text><text x="175" y="91">S3</text><text x="205" y="202">PIT LANE →</text><text x="344" y="289" textAnchor="middle">START / FINISH</text></g>
          {markerOrder.map((driver) => {
            const visual = visuals.get(driver.driverId)!;
            const label = driver.status === "retired" ? "DNF" : statusText(driver, visual);
            const labelOffset = markerLabelOffset(driver.gridPosition);
            return (
            <g key={driver.driverId} ref={(node) => { markerRefs.current[driver.driverId] = node; }} className="car-marker engine-car-marker"
              onClick={() => selectDriver(driver.driverId)} role="button" tabIndex={0}
              aria-label={`Select ${driver.name}, lap ${driver.status === "finished" ? driver.completedLaps : driver.completedLaps + 1}, ${driver.pitPhase}, ${visual.route} route`}
              onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectDriver(driver.driverId); } }}>
              <title>{`${driver.name} · ${driver.pitPhase}`}</title>
              <circle r="21" fill="transparent" />
              <circle className="battle-marker-ring" r="13" fill="none" stroke={driver.color} strokeWidth="1" strokeDasharray="3 3" />
              <circle r="11" fill={driver.color} opacity=".48" filter="url(#engine-marker-glow)" />
              <circle className="pit-ring" r="10" fill="none" stroke="#c1f27b" strokeWidth="1.3" />
              {snapshot.selectedDriverId === driver.driverId && <circle r="10" fill="none" stroke={driver.color} strokeWidth="1.1" opacity=".95" />}
              <circle r="5.2" fill={driver.color} stroke="#0b1014" strokeWidth="1.8" />
              <circle r="1.7" fill="#f6ffe9" opacity=".65" />
              <path className="engine-marker-leader" d={`M ${Math.sign(labelOffset.x) * 7} ${Math.sign(labelOffset.y) * 6} L ${labelOffset.x - Math.sign(labelOffset.x) * 17} ${labelOffset.y}`} stroke={driver.color} strokeWidth=".8" opacity=".65" fill="none" />
              <g className={`engine-marker-label ${snapshot.selectedDriverId === driver.driverId ? "is-selected" : ""}`} transform={`translate(${labelOffset.x} ${labelOffset.y})`}>
                <rect x="-18" y="-9" width="36" height="18" rx="3" stroke={driver.color} />
                <text x="0" y="3" textAnchor="middle">{driver.abbreviation}</text>
              </g>
              {label && snapshot.selectedDriverId === driver.driverId && <g className="engine-pit-status" aria-hidden="true">
                <rect x="-25" y="13" width="50" height="13" rx="3" />
                <text x="0" y="22" textAnchor="middle">{label}</text>
              </g>}
            </g>
          );})}
          </g>
        </svg>
        <div className="map-compass"><Navigation size={14} /><span>N</span></div>
      </div>
      <div className="engine-monitor-toolbar">
        <span className="engine-viewing"><i style={{ background: snapshot.selectedDriver.color }} /><strong>{snapshot.selectedDriver.abbreviation}</strong><span>P{snapshot.selectedDriver.position} · SELECTED</span></span>
        {!hero && <div className="engine-map-camera" role="group" aria-label="Circuit camera controls">
          {onAutoBattle && <button type="button" aria-label="Auto focus battles" aria-pressed={autoBattle} onClick={onAutoBattle}>AUTO</button>}
          <button type="button" onClick={() => { onOverview?.(); setCamera((current) => zoomTrackCamera(current, "in")); }} aria-label="Zoom in circuit" disabled={camera.zoom >= 2.5}><Plus size={15} /></button>
          <button type="button" onClick={() => { onOverview?.(); setCamera((current) => zoomTrackCamera(current, "out")); }} aria-label="Zoom out circuit" disabled={camera.zoom <= 1}><Minus size={15} /></button>
          <button type="button" onClick={() => { onOverview?.(); setPanEnabled((current) => !current); }} aria-label="Pan circuit" aria-pressed={panEnabled}><Move size={14} /></button>
          <button type="button" onClick={() => { onOverview?.(); battleLockRef.current = null; setCamera(DEFAULT_TRACK_CAMERA); setPanEnabled(false); }} aria-label="Reset circuit view"><RotateCcw size={14} /></button>
          <span aria-live="polite">{autoBattle ? "AUTO" : battleId && snapshot.competition.battles.some(b => b.id === battleId) ? "FOCUS" : `${Math.round(camera.zoom * 100)}%`}</span>
        </div>}
      </div>
      <div className="engine-pit-ribbon" role="status"><span>PIT LANE</span>{pitDrivers.length ? pitDrivers.map((driver) => <span key={driver.driverId} className="engine-pit-chip"><i style={{ background: driver.color }} /><b>{driver.abbreviation}</b> {statusText(driver, visuals.get(driver.driverId)!)}</span>) : <span className="muted">CLEAR · ALL CARS ON TRACK</span>}</div>
      <div className="map-legend"><span>ILLUSTRATIVE CIRCUIT · FICTIONAL SIMULATION</span><span className="map-state">TICK {snapshot.tick}</span></div>
    </section>
  );
}

