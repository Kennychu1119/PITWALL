"use client";
import { realCircuit } from "@/data/circuits/real-circuits";
import { circuitGeometry, circuitPitLayout } from "@/data/circuits/registry";
import {
  memo,
  useCallback,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Move,
  RotateCcw,
} from "lucide-react";
import { useRacePresentation } from "./race-presentation";
import { LegacyEngineTrackMap } from "./legacy-engine-track-map";
import {
  monitorTrackPoint,
} from "@/animation/bellara-monitor-geometry";
import {
  pickMonitorBattle,
  advanceMonitorBlend,
  advanceLateralBlend,
  sampleLateralBlend,
  sampleMonitorBlend,
  laneHistories,
  laneAt,
  monitorPose,
  shortestAngle,
} from "@/animation/monitor-motion";
import { type SnapshotBlend } from "@/animation/snapshot-blend";
import { MONITOR_VISUAL, monitorMarkerScale } from "@/animation/monitor-visual-style";
import { monitorGarageWidth, monitorRoadStyle } from "@/animation/monitor-road-style";
import { monitorPackLayout, monitorPackNeighbors, monitorRoadNeighbors } from "@/animation/monitor-pack-layout";
import { DISTANCE_SCALE } from "@/simulation/engine/fixed-progress";
import { corridorLabel, isCorridorModel } from "@/domain/corridors";
import {
  formatGap,
  type SnapshotDriver,
} from "@/simulation/runtime/race-snapshot";

type Props = {
  historical?: boolean;
  focusDriverIds?: readonly string[];
  hero?: boolean;
  battleId?: string | null;
  autoBattle?: boolean;
  onAutoBattle?: () => void;
  onOverview?: () => void;
};
type Camera = { zoom: number; x: number; y: number };
type MarkerNodes = {
  root: SVGGElement;
  label: SVGGElement;
  translation: SVGTransform;
  rotation: SVGTransform;
  scaling: SVGTransform;
  x?: number;
  y?: number;
  angle?: number;
  scale?: number;
};
const OVERVIEW: Camera = { zoom: 1, x: 520, y: 325 };
const cameraTransform = (c: Camera) =>
  `translate(520 325) scale(${c.zoom}) translate(${-c.x} ${-c.y})`;
function updateAttribute(node: SVGElement, name: string, value: string) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}
const subscribe = () => () => {};
const hydrate = () => true;
const server = () => false;
const PIT_PHASES = ["PIT_ENTRY", "PIT_LANE", "PIT_WAIT", "PIT_APPROACH", "PIT_CLEARANCE", "PIT_SERVICE", "PIT_EXIT"];
const curbPath = (from: number, to: number, side: 1 | -1) =>
  Array.from({ length: 25 }, (_, i) => {
    const p = monitorTrackPoint(from + ((to - from) * i) / 24);
    const edge = side * (MONITOR_VISUAL.trackSurface / 2 - 2);
    return `${i ? "L" : "M"}${p.x + p.nx * edge} ${p.y + p.ny * edge}`;
  }).join(" ");
const curbPaths = [0.075, 0.29, 0.56].map((from, i) => curbPath(from, from + 0.022, i === 1 ? -1 : 1));

/** Geometry selection is presentation-only. Historical records never change. */
export function EngineTrackMap(props: Props) {
  const [classic, setClassic] = useState(false);
  const { snapshot } = useRacePresentation();
  const corridorModel = isCorridorModel(snapshot.modelVersion);
  return classic && !corridorModel ? (
    <div className="monitor-compat">
      <button className="text-button" onClick={() => setClassic(false)}>
        Use Bellara monitor v2
      </button>
      <LegacyEngineTrackMap {...props} />
    </div>
  ) : (
    <MonitorTrack {...props} onClassic={corridorModel ? undefined : () => setClassic(true)} />
  );
}

function MonitorTrack({
  hero = false,
  historical = false,
  battleId = null,
  autoBattle = false,
  onAutoBattle,
  onOverview,
  focusDriverIds,
  onClassic,
}: Props & { onClassic?: () => void }) {
  const { snapshot, playing, selectDriver, runtimeRevision } =
    useRacePresentation();
  const geometry = circuitGeometry(snapshot.circuit);
  const monitorTrackPoint = geometry.point;
  const track = snapshot.circuit && snapshot.circuit.geometryVersion !== "monza-1.0.0"
    ? realCircuit(snapshot.circuit.id, snapshot.circuit.geometryVersion) : undefined;
  const visual = monitorRoadStyle(geometry);
  const asphaltClip = `${useId()}-asphalt`;
  const hydrated = useSyncExternalStore(subscribe, hydrate, server);
  const [viewScale, setViewScale] = useState(0);
  const [expanded, setExpanded] = useState(false),
    [hovered, setHovered] = useState<string | null>(null);
  const [mode, setMode] = useState("overview"),
    [manual, setManual] = useState<Camera>(OVERVIEW),
    [pan, setPan] = useState(false);
  const [override, setOverride] = useState<string | null>(null);
  const signature = [battleId, autoBattle, focusDriverIds?.join(",")].join("/");
  const external =
    override !== signature &&
    (battleId || autoBattle || focusDriverIds?.length);
  const cameraMode = external
    ? focusDriverIds?.length
      ? "driver"
      : "battle"
    : mode;
  const svg = useRef<SVGSVGElement>(null),
    surface = useRef<SVGGElement>(null),
    layer = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    if (!hydrated || !svg.current) return;
    const element = svg.current;
    const measure = (width: number, height: number) => setViewScale(Math.min(width / 1040, height / 650));
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width, entry.contentRect.height));
    measure(element.clientWidth, element.clientHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hydrated]);
  const nodes = useRef(new Map<string, MarkerNodes>());
  const previous = useRef<typeof snapshot | null>(null),
    blendSource = useRef<typeof snapshot | null>(null),
    revision = useRef(runtimeRevision);
  const lateralBlends = useRef<Record<string, SnapshotBlend>>({});
  const blends = useRef<Record<string, SnapshotBlend>>({}),
    drawn = useRef<Record<string, number>>({}),
    angles = useRef<Record<string, number>>({});
  const frameTime = useRef<number | null>(null);
  const labelPlacement = useRef({ key: "", at: -Infinity, offsets: new Map<string, { x: number; y: number }>(), dense: new Set<string>(), nearest: new Map<string, number>() });
  const shownCamera = useRef<Camera>(OVERVIEW),
    lock = useRef<{ id: string; since: number } | null>(null);
  const pitLock = useRef<{
    id: string;
    selection: string;
    exitTick: number | null;
  } | null>(null);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    camera: Camera;
  } | null>(null);
  const teamKey = [...new Set(snapshot.runningOrder.map((d) => d.teamId))]
    .sort()
    .join(",");
  const pit = useMemo(
    () =>
      circuitPitLayout(
        teamKey.split(","),
        snapshot.pitModel.entryUnits / snapshot.lapUnits,
        snapshot.pitModel.exitUnits / snapshot.lapUnits,
        snapshot.circuit,
      ),
    [
      snapshot.circuit,
      teamKey,
      snapshot.pitModel.entryUnits,
      snapshot.pitModel.exitUnits,
      snapshot.lapUnits,
    ],
  );
  const lanes = useMemo(() => isCorridorModel(snapshot.modelVersion) ? null : laneHistories(snapshot), [snapshot]);
  const boxesByTeam = useMemo(() => new Map(pit.boxes.map(box => [box.teamId, box])), [pit]);
  const carOrder = [...snapshot.runningOrder].sort(
    (a, b) => Number(a.driverId === snapshot.selectedDriverId) - Number(b.driverId === snapshot.selectedDriverId) || a.gridPosition - b.gridPosition,
  );
  const pack = cameraMode === "pack" ? monitorPackNeighbors(snapshot.runningOrder, snapshot.selectedDriver,
    snapshot.lapUnits * DISTANCE_SCALE) : [];
  const inspected =
    snapshot.runningOrder.find((d) => d.driverId === hovered) ??
    snapshot.selectedDriver;
  const pitDrivers = snapshot.runningOrder.filter(
    (d) => d.status === "running" && d.pitPhase !== "ON_TRACK",
  );
  const racingDrivers = snapshot.runningOrder.filter((d) => d.status === "running");
  const raceSpanLaps = racingDrivers.length > 1
    ? (Math.max(...racingDrivers.map((d) => d.progressSubunits))
      - Math.min(...racingDrivers.map((d) => d.progressSubunits))) / (snapshot.lapUnits * DISTANCE_SCALE)
    : null;
  const overlap = pit.boxes.filter(
    (b) =>
      snapshot.runningOrder.filter(
        (d) =>
          d.teamId === b.teamId &&
          d.pitPhase === "PIT_SERVICE" &&
          d.status === "running",
      ).length > 1,
  );
  const yellow = snapshot.yellowZone;
  const yellowPath = yellow
    ? Array.from({ length: 80 }, (_, i) => {
        const p = monitorTrackPoint((yellow.from + ((yellow.to - yellow.from) * i) / 79) / snapshot.lapUnits);
        return `${i ? "L" : "M"} ${p.x} ${p.y}`;
      }).join(" ")
    : "";
  const changeMode = (next: string) => {
    setOverride(signature);
    setMode(next);
    setPan(false);
    if (next === "overview") {
      setManual(OVERVIEW);
      onOverview?.();
      lock.current = null;
    }
  };

  useLayoutEffect(() => {
    if (!hydrated || !viewScale) return;
    const published = previous.current;
    const changed = !published || published.tick !== snapshot.tick;
    const old = changed ? published : blendSource.current;
    const reset =
      revision.current !== runtimeRevision ||
      !published ||
      snapshot.tick < published.tick ||
      snapshot.scenarioId !== published.scenarioId;
    if (changed) blendSource.current = published;
    const forward =
      !reset && playing && old !== null && snapshot.tick > old.tick;
    if (reset) {
      blends.current = {};
      lateralBlends.current = {};
      drawn.current = {};
      angles.current = {};
      shownCamera.current = OVERVIEW;
      lock.current = null;
      pitLock.current = null;
    }
    revision.current = runtimeRevision;
    const oldDrivers = new Map(old?.runningOrder.map((d) => [d.driverId, d]));
    const now = window.performance.now(),
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const d of snapshot.runningOrder) {
      blends.current[d.driverId] = advanceMonitorBlend(
        blends.current[d.driverId],
        d.progressSubunits,
        drawn.current[d.driverId],
        now,
        forward && !reduced,
      );
      if (d.corridor) lateralBlends.current[d.driverId] = advanceLateralBlend(
        lateralBlends.current[d.driverId], d.corridor.offset / 1000, now, forward && !reduced,
      );
    }
    const mobile = window.innerWidth <= 600;
    const battles = snapshot.competition.battles;
    const choice = pickMonitorBattle(
      battles,
      battleId,
      lock.current,
      snapshot.tick,
      cameraMode === "battle",
    );
    lock.current = choice.lock;
    const active = choice.active;
    const liveBattle = battles.find(battle => battle.id === active?.id && ["ATTACKING", "SIDE_BY_SIDE"].includes(battle.status))
      ?? battles.find(battle => ["ATTACKING", "SIDE_BY_SIDE"].includes(battle.status)
        && [battle.attackerId, battle.defenderId].includes(snapshot.selectedDriverId))
      ?? battles.find(battle => battle.status === "SIDE_BY_SIDE");
    const battleIds = liveBattle ? [liveBattle.attackerId, liveBattle.defenderId] : [];
    const focusedBattle = active;
    const battleTarget = focusedBattle
      ? [
          focusedBattle.attackerId,
          focusedBattle.defenderId,
          ...(focusedBattle.thirdDriverId ? [focusedBattle.thirdDriverId] : []),
        ]
      : [];
    if (cameraMode !== "pit") pitLock.current = null;
    else {
      const held = snapshot.runningOrder.find(
        (d) => d.driverId === pitLock.current?.id,
      );
      if (
        held?.pitPhase === "ON_TRACK" &&
        pitLock.current &&
        pitLock.current.exitTick === null
      )
        pitLock.current.exitTick = snapshot.tick;
      const changedSelection =
        pitLock.current?.selection !== snapshot.selectedDriverId;
      const elapsed =
        pitLock.current?.exitTick !== null &&
        pitLock.current?.exitTick !== undefined &&
        snapshot.tick - pitLock.current.exitTick > 60;
      if (!held || changedSelection || elapsed) {
        const next = PIT_PHASES.includes(snapshot.selectedDriver.pitPhase)
          ? snapshot.selectedDriver
          : snapshot.runningOrder.find((d) => PIT_PHASES.includes(d.pitPhase));
        pitLock.current = next
          ? {
              id: next.driverId,
              selection: snapshot.selectedDriverId,
              exitTick: null,
            }
          : null;
      }
    }
    const targetIds =
      cameraMode === "battle"
        ? battleTarget
        : cameraMode === "pack"
          ? [snapshot.selectedDriverId]
          : cameraMode === "driver"
          ? focusDriverIds?.length
            ? focusDriverIds
            : [snapshot.selectedDriverId]
          : cameraMode === "pit"
            ? [pitLock.current?.id ?? snapshot.selectedDriverId]
            : [];
    const placements = labelPlacement.current;
    const placementKey = [runtimeRevision, viewScale, cameraMode, manual.x, manual.y, manual.zoom,
      snapshot.selectedDriverId, hovered, targetIds.join(","), ...(playing ? [] : battleIds)].join("/");
    if (reset || placements.key !== placementKey) {
      placements.key = placementKey;
      placements.at = -Infinity;
      placements.offsets.clear();
      placements.dense.clear();
      placements.nearest.clear();
    }
    const markers = snapshot.runningOrder.map(d => {
      const battle = battleIds.includes(d.driverId);
      const focused = targetIds.includes(d.driverId);
      const selected = d.driverId === snapshot.selectedDriverId;
      const priority = selected ? 4 : snapshot.controlledDriverIds.includes(d.driverId) ? 3
        : battle ? 2 : d.driverId === hovered ? 1 : 0;
      const node = nodes.current.get(d.driverId);
      if (node) {
        node.root.classList.toggle("is-battle", battle);
        updateAttribute(node.root, "opacity", d.status === "retired" ? ".45" : priority ? "1" : ".82");
        if (d.corridor) updateAttribute(node.root, "data-lane-mode", corridorLabel(d.corridor.offset));
      }
      return { d, node, focused, priority, box: boxesByTeam.get(d.teamId), previous: oldDrivers.get(d.driverId) ?? null };
    });
    let frame = 0,
      lastFrame = reset ? now : (frameTime.current ?? now);
    const draw = (time: number) => {
      // A queued RAF timestamp can predate a layout-effect sample in the same
      // browser frame. Keep the presentation clock monotonic within this blend.
      time = Math.max(time, lastFrame);
      const dt = Math.max(0, time - lastFrame);
      lastFrame = time;
      frameTime.current = time;
      let moving = false;
      const samples = markers.map(marker => {
        const { d } = marker;
        const blend = blends.current[d.driverId],
          { progress, alpha } = sampleMonitorBlend(
            blend,
            time,
            drawn.current[d.driverId],
            playing && !reduced,
          );
        moving ||= alpha < 1;
        const renderTick = forward
          ? old.tick + (snapshot.tick - old.tick) * alpha
          : snapshot.tick;
        const lateral = d.corridor ? sampleLateralBlend(lateralBlends.current[d.driverId], time) : null;
        moving ||= lateral?.moving ?? false;
        const legacyLane = lateral ? null
          : laneAt(lanes!.get(d.driverId)!, d.status === "retired" ? (d.condition?.retiredTick ?? renderTick) : renderTick);
        const pose = monitorPose(
          snapshot,
          d,
          pit,
          progress,
          reset ? null : marker.previous,
          lateral?.offset ?? (reduced ? 0 : legacyLane!.offset),
        );
        return { marker, pose, legacyLane };
      });
      const focus = targetIds.length ? samples.filter(s => s.marker.focused) : [];
      const target = focus.length
        ? {
            zoom: cameraMode === "pack" ? (mobile ? 3.35 : 2.85)
              : cameraMode === "pit" ? track?.pitZoom ?? 2.25 : track?.focusZoom ?? 1.8,
            x: focus.reduce((n, s) => n + s.pose.x, 0) / focus.length,
            y: focus.reduce((n, s) => n + s.pose.y, 0) / focus.length,
          }
        : mode === "manual"
          ? manual
          : cameraMode === "battle" && lock.current
            ? shownCamera.current // Hold a resolved battle's view until its dwell ends.
            : OVERVIEW;
      const before = shownCamera.current,
        // Paused inspection must settle synchronously, not keep an RAF camera
        // animation alive after authoritative movement has frozen.
        k = reduced || reset || !playing ? 1 : 1 - Math.exp(-dt / 180);
      const c = {
        zoom: before.zoom + (target.zoom - before.zoom) * k,
        x: before.x + (target.x - before.x) * k,
        y: before.y + (target.y - before.y) * k,
      };
      shownCamera.current = c;
      const transform = cameraTransform(c);
      if (surface.current) updateAttribute(surface.current, "transform", transform);
      if (layer.current) updateAttribute(layer.current, "transform", transform);
      moving ||=
        Math.abs(c.x - target.x) +
          Math.abs(c.y - target.y) +
          Math.abs(c.zoom - target.zoom) >
        0.08;
      const refreshLayout = time - placements.at >= 120 || (!playing && changed);
      if (refreshLayout) {
        placements.nearest.clear();
        const lap = snapshot.lapUnits * DISTANCE_SCALE;
        for (let i = 0; i < samples.length; i++) {
          const a = samples[i];
          for (let j = i + 1; j < samples.length; j++) {
            const b = samples[j];
            if (!monitorRoadNeighbors(a.pose, b.pose, lap)) continue;
            const distance = Math.hypot(a.pose.x - b.pose.x, a.pose.y - b.pose.y);
            for (const id of [a.marker.d.driverId, b.marker.d.driverId]) {
              const current = placements.nearest.get(id) ?? Infinity;
              if (distance < current) placements.nearest.set(id, distance);
            }
          }
        }
      }
      const scaled = samples.map(sample => {
        const { pose, marker } = sample;
        const inPit = pose.route === "pit";
        const left = inPit ? visual.pitWidth / 2 : visual.edgeAt(pose.fraction, 1);
        const right = inPit ? left : visual.edgeAt(pose.fraction, -1);
        const roadWidth = left + right;
        const availableWidth = 2 * Math.min(left - pose.lateralOffset, right + pose.lateralOffset);
        const boxDistance = Math.abs(pose.routeDistance - (marker.box?.distance ?? Infinity));
        const boxFactor = visual.asphalt && inPit ? .73 + .27 * Math.min(1, boxDistance / 30) : 1;
        // The legacy fixed-pixel car glyph represented ~38–46 m on imported
        // real-circuit drawings. Keep it selectable while reducing the visual
        // compression; this scale never changes the authoritative pose.
        const scale = monitorMarkerScale(viewScale, c.zoom, availableWidth, 0, inPit, boxFactor, roadWidth)
          * (track ? 0.5 : 1);
        const neighbor = placements.nearest.get(marker.d.driverId) ?? Infinity;
        const compact = 1 - (.21 - .1 * Math.min(1, (c.zoom - 1) / 1.7)) * Math.max(0, 1 - neighbor / 20);
        return { ...sample, roadWidth, scale: scale * compact };
      });
      if (refreshLayout) {
        placements.at = time;
        const layout = monitorPackLayout(
          scaled.map((s) => ({
            id: s.marker.d.driverId,
            x: s.pose.x,
            y: s.pose.y,
            angle: s.pose.angle,
            scale: s.scale,
            priority: s.marker.priority,
          })),
          c,
          viewScale,
          mobile,
        );
        placements.offsets = layout.labels;
        placements.dense = layout.dense;
      }
      for (const { marker: { d, node }, pose, legacyLane, scale, roadWidth } of scaled) {
        if (!node) continue;
        const angle = shortestAngle(
          angles.current[d.driverId] ?? pose.angle,
          pose.angle,
        );
        angles.current[d.driverId] = angle;
        if (node.x !== pose.x || node.y !== pose.y) {
          node.translation.setTranslate(pose.x, pose.y);
          node.x = pose.x;
          node.y = pose.y;
        }
        const dense = placements.dense.has(d.driverId);
        const priorScale = node.scale ?? scale;
        const renderedScale = !playing || reduced || reset || Math.abs(priorScale - scale) < .008
          ? scale : priorScale + (scale - priorScale) * (1 - Math.exp(-dt / 85));
        node.root.classList.toggle("is-dense", dense);
        if (node.angle !== angle) {
          node.rotation.setRotate(angle, 0, 0);
          node.angle = angle;
          updateAttribute(node.root, "data-heading", String(angle));
        }
        if (node.scale !== renderedScale) {
          node.scaling.setScale(renderedScale, renderedScale);
          node.scale = renderedScale;
          updateAttribute(node.root, "data-car-scale", String(renderedScale));
        }
        updateAttribute(node.root, "data-road-width", String(Math.round(roadWidth * 10) / 10));
        updateAttribute(node.root,
          "data-lateral-offset",
          String(pose.lateralOffset),
        );
        updateAttribute(node.root,
          "data-progress-subunits",
          String(pose.progressSubunits),
        );
        updateAttribute(node.root, "data-visual-route", pose.route);
        updateAttribute(node.root, "data-visual-segment", pose.segment);
        if (legacyLane) updateAttribute(node.root, "data-lane-mode", legacyLane.mode);
        node.root.classList.toggle("is-service", d.status === "running" && pose.segment === "service");
        const l = placements.offsets.get(d.driverId);
        updateAttribute(node.label, "visibility", l ? "visible" : "hidden");
        if (l)
          updateAttribute(node.label,
            "transform",
            `translate(${l.x} ${l.y}) scale(${1 / (viewScale * c.zoom)})`,
          );
        drawn.current[d.driverId] = pose.progressSubunits;
      }
      if (moving && !document.hidden)
        frame = window.requestAnimationFrame(draw);
    };
    draw(now);
    previous.current = snapshot;
    const visibility = () => {
      window.cancelAnimationFrame(frame);
      if (!document.hidden) draw(window.performance.now());
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [
    snapshot,
    playing,
    hydrated,
    viewScale,
    runtimeRevision,
    pit,
    lanes,
    cameraMode,
    track,
    visual,
    boxesByTeam,
    mode,
    manual,
    battleId,
    focusDriverIds,
    hovered,
  ]);

  const manualCamera = (c: Camera) => {
    setOverride(signature);
    setMode("manual");
    setManual({
      zoom: Math.max(1, Math.min(3.5, c.zoom)),
      x: Math.max(100, Math.min(940, c.x)),
      y: Math.max(60, Math.min(590, c.y)),
    });
    onOverview?.();
  };
  const startPan = (event: PointerEvent<SVGSVGElement>) => {
    if (!pan || (event.target as Element).closest(".engine-car-marker")) return;
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      camera: shownCamera.current,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const movePan = (event: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const ratio = 1 / (viewScale * d.camera.zoom);
    manualCamera({
      ...d.camera,
      x: d.camera.x - (event.clientX - d.x) * ratio,
      y: d.camera.y - (event.clientY - d.y) * ratio,
    });
  };
  const endPan = () => {
    drag.current = null;
  };
  const markerRef = useCallback((id: string, node: SVGGElement | null) => {
    if (!node) {
      nodes.current.delete(id);
      return;
    }
    const owner = node.ownerSVGElement!;
    const body = node.querySelector<SVGGElement>(".monitor-car-body")!;
    const translation = node.transform.baseVal.initialize(owner.createSVGTransform());
    const rotation = body.transform.baseVal.initialize(owner.createSVGTransform());
    const scaling = body.transform.baseVal.appendItem(owner.createSVGTransform());
    nodes.current.set(id, {
      root: node,
      label: node.querySelector(".monitor-car-label")!,
      translation, rotation, scaling,
    });
  }, []);
  const finish = monitorTrackPoint(0);
  return (
    <section
      className={`panel track-panel engine-track-panel monitor-v2 ${expanded ? "track-expanded" : ""} ${hero ? "hero-track" : ""}`}
      data-sim-tick={snapshot.tick}
      data-geometry-version={geometry.version}
    >
      <div className="panel-heading">
        <h2>
          <span className="status-dot" /> CIRCUIT MONITOR
        </h2>
        <div className="panel-tools">
          <span>
            {historical ? "REPLAY" : playing ? "LIVE SIMULATION" : "PAUSED"} · T
            {snapshot.tick}
          </span>
          <button
            className="icon-button"
            onClick={() => setExpanded(!expanded)}
            aria-label={
              expanded ? "Collapse circuit map" : "Expand circuit map"
            }
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>
      <div className="monitor-title">
        <div>
          <span>{geometry.label} / {geometry.version}</span>
          <h3>{geometry.name}</h3>
        </div>
        <strong>
          {String(snapshot.leaderLap).padStart(2, "0")}
          <small> / {snapshot.raceLaps}</small>
        </strong>
      </div>
      <div className="map-canvas">
        <svg
          viewBox="0 0 1040 650"
          aria-hidden="true"
          className="monitor-surface"
        >
          <defs>
            <pattern
              id="monitor-grid-v2"
              width="40"
              height="40"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M40 0H0V40"
                fill="none"
                stroke="#52616b"
                strokeWidth=".6"
              />
            </pattern>
            {visual.asphalt && <clipPath id={asphaltClip}><path d={visual.asphalt} /></clipPath>}
            <pattern
              id="monitor-finish-v2"
              width="8"
              height="8"
              patternUnits="userSpaceOnUse"
            >
              <rect width="8" height="8" fill="#cbd8d1" />
              <path d="M0 0H4V4H0ZM4 4H8V8H4Z" fill="#142126" />
            </pattern>
          </defs>
          <rect width="1040" height="650" fill="#0a1219" />
          <rect
            width="1040"
            height="650"
            fill="url(#monitor-grid-v2)"
            opacity=".12"
          />
          <g ref={surface} transform={cameraTransform(OVERVIEW)}>
            <text
              className="monitor-watermark"
              x="520"
              y="310"
              textAnchor="middle"
            >
              {geometry.label}
            </text>
            <text
              className="monitor-submark"
              x="520"
              y="335"
              textAnchor="middle"
            >
              {track ? "MAPPED CIRCUIT · LIVE STRATEGY" : "SCHEMATIC CIRCUIT · LIVE STRATEGY"}
            </text>
            {visual.asphalt ? <>
              <path d={visual.asphalt} fill="none" stroke="#03090e" strokeWidth="4.2" strokeLinejoin="round" />
              <path className="monitor-road-asphalt" d={visual.asphalt} fill="#273741" stroke="#65747d" strokeWidth="1.4"
                strokeLinejoin="round" data-nominal-width={visual.nominalWidth} />
            </> : <>
              <path d={geometry.curve.path} fill="none" stroke="#03090e" strokeWidth={MONITOR_VISUAL.trackShadow} />
              <path d={geometry.curve.path} fill="none" stroke="#586974" strokeWidth={MONITOR_VISUAL.trackEdge} />
              <path className="monitor-road-asphalt" d={geometry.curve.path} fill="none" stroke="#263640"
                strokeWidth={visual.nominalWidth} data-nominal-width={visual.nominalWidth} />
            </>}
            {(snapshot.circuit ? [] : curbPaths).map((path) => (
              <path
                key={path}
                d={path}
                fill="none"
                stroke="#b3bdb3"
                strokeWidth="2.2"
                strokeDasharray="5 4"
                opacity=".62"
              />
            ))}
            <path
              d={geometry.curve.path}
              fill="none"
              stroke="#b1c3bf"
              strokeWidth="1"
              strokeDasharray="7 14"
              opacity=".22"
            />
            {visual.bridge && <>
              <path d={visual.bridge} fill="#31444e" />
              <path d={visual.bridgeRails!} fill="none" stroke="#9eb1b3" strokeWidth="2.3" strokeLinejoin="round" />
              <path d={visual.bridgeLine!} fill="none" stroke="#b1c3bf" strokeWidth="1" strokeDasharray="7 14" opacity=".28" />
            </>}
            <path
              d={yellowPath}
              fill="none"
              stroke="#e7be5c"
              strokeWidth={visual.asphalt ? visual.nominalWidth * 1.5 : visual.nominalWidth - 2}
              clipPath={visual.asphalt ? `url(#${asphaltClip})` : undefined}
              opacity=".55"
              aria-label="Active local yellow zone"
            />
            <path d={pit.path} fill="none" stroke="#0a151a" strokeWidth={visual.pitWidth + 4} />
            <path d={pit.path} fill="none" stroke="#78928b" strokeWidth={visual.pitWidth + 1.5} />
            <path className="monitor-pit-asphalt" d={pit.path} fill="none" stroke="#1a302f" strokeWidth={visual.pitWidth} />
            <path
              d={pit.path}
              fill="none"
              stroke="#a0bc9d"
              strokeWidth="1"
              strokeDasharray="4 9"
              opacity=".36"
            />
            <text
              className="monitor-pit-label"
              x={pit.entry.x + 10}
              y={pit.entry.y + 34}
            >
              IN ↘
            </text>
            <text
              className="monitor-pit-label"
              x={pit.exit.x + 14}
              y={pit.exit.y + 35}
            >
              OUT ↗
            </text>
            <text
              className="monitor-pit-label"
              x={(pit.entry.x + pit.exit.x) / 2}
              y={snapshot.circuit ? pit.laneY + 46 : 521}
              textAnchor="middle"
            >
              PIT LANE
            </text>
            {pit.boxes.map((b) => {
              const team = snapshot.runningOrder.find(
                (d) => d.teamId === b.teamId,
              )!;
              const service = snapshot.runningOrder.filter(
                (d) => d.teamId === b.teamId && d.status === "running" && d.pitPhase === "PIT_SERVICE",
              );
              if (visual.asphalt) {
                const width = monitorGarageWidth(b, pit);
                const y = visual.pitWidth / 2 + 4;
                const driver = service[0];
                return <g key={b.teamId} className={`monitor-garage is-compact ${driver ? "has-service" : ""}`} data-team-garage={b.teamId}
                  transform={`translate(${b.x} ${b.y}) rotate(${pit.sample(b.distance).angle})`}>
                  <title>{`${team.teamName} · Garage ${b.label}`}</title>
                  <path d={`M0 ${y - 3}V${y}`} stroke="#667e76" strokeWidth=".7" />
                  <rect x={-width / 2} y={y} width={width} height="10" rx="1" style={{ stroke: team.color }} />
                  {(width >= 7 || driver) && <text x="0" y={width >= 7 ? y + 7.3 : y + 20} textAnchor="middle">{b.label}</text>}
                  {driver && <path d={`M${-width / 2} ${y + 12}h${width * (1 - driver.pitServiceRemainingMs / snapshot.pitModel.serviceMs)}`}
                    stroke="#c1ec79" strokeWidth="1.5" />}
                </g>;
              }
              return (
                <g
                  key={b.teamId}
                  className={`monitor-garage ${service.length ? "has-service" : ""}`}
                  data-team-garage={b.teamId}
                >
                  <title>{`${team.teamName} · Garage ${b.label}`}</title>
                  <path d={`M ${b.x} 570 V575`} stroke="#4f7166" />
                  <rect x={b.x - 8} y="578" width="16" height="26" rx="2" />
                  <path
                    d={`M ${b.x - 7} 581 h14`}
                    stroke={team.color}
                    strokeWidth="2"
                  />
                  <text x={b.x} y="596" textAnchor="middle">
                    {b.label}
                  </text>
                  {service.length > 1 && (
                    <text x={b.x} y="620" textAnchor="middle">
                      ×{service.length}
                    </text>
                  )}
                  {service.length > 0 && (
                    <path
                      d={`M ${b.x - 8} 608 h${16 * (1 - service[0].pitServiceRemainingMs / snapshot.pitModel.serviceMs)}`}
                      stroke="#c1ec79"
                      strokeWidth="2"
                    />
                  )}
                </g>
              );
            })}
            <g
              transform={`translate(${finish.x} ${finish.y}) rotate(${finish.angle})`}
            >
              <rect
                x="-4"
                y={-visual.edgeAt(0, -1)}
                width="8"
                height={visual.widthAt(0)}
                fill="url(#monitor-finish-v2)"
              />
              <path
                d="M30 -5L38 0L30 5"
                fill="none"
                stroke="#aec6bc"
                strokeWidth="2"
              />
            </g>
            <text
              className="monitor-pit-label"
              x={finish.x}
              y={finish.y + 40}
              textAnchor="middle"
            >
              START / FINISH →
            </text>
            {(track ? [0, ...track.sectors] : [0.12, 0.4, 0.7]).map((f, i) => {
              const p = monitorTrackPoint(f);
              return (
                <text
                  key={f}
                  className="monitor-sector"
                  x={p.x + p.nx * 34}
                  y={p.y + p.ny * 34}
                >
                  S{i + 1}
                </text>
              );
            })}
          </g>
        </svg>
        <svg
          ref={svg}
          viewBox="0 0 1040 650"
          role="group"
          aria-label={`${snapshot.runningOrder.length} authoritative racing cars on ${geometry.name}; ${geometry.version}`}
          className={pan ? "map-pan-enabled" : ""}
          onPointerDown={startPan}
          onPointerMove={movePan}
          onPointerUp={endPan}
          onPointerCancel={endPan}
        >
          <g ref={layer} transform={cameraTransform(OVERVIEW)}>
            {hydrated &&
              carOrder.map((d) => (
                <MonitorCar
                  key={d.driverId}
                  driver={d}
                  selected={d.driverId === snapshot.selectedDriverId}
                  managed={snapshot.controlledDriverIds.includes(d.driverId)}
                  register={markerRef}
                  onSelect={selectDriver}
                  onHover={setHovered}
                />
              ))}
          </g>
        </svg>
      </div>
      {track && <a className="monitor-map-credit" href="https://www.openstreetmap.org/copyright">
        © OpenStreetMap contributors
      </a>}
      <div
        className="monitor-camera-controls"
        role="group"
        aria-label="Circuit camera controls"
      >
        <label>
          CAMERA
          <select
            aria-label="Camera mode"
            value={cameraMode}
            onChange={(e) => changeMode(e.target.value)}
          >
            <option value="overview">Full track</option>
            <option value="driver">Follow selected</option>
            <option value="battle">Follow battle</option>
            <option value="pack">Inspect pack</option>
            <option value="pit">Follow pit stop</option>
            {mode === "manual" && <option value="manual">Manual view</option>}
          </select>
        </label>
        {onAutoBattle && (
          <button
            onClick={() => {
              setOverride(null);
              setMode("battle");
              onAutoBattle();
            }}
            aria-pressed={autoBattle}
            aria-label="Auto focus battles"
          >
            AUTO
          </button>
        )}
        <button
          aria-label="Zoom in circuit"
          onClick={() =>
            manualCamera({
              ...shownCamera.current,
              zoom: shownCamera.current.zoom * 1.25,
            })
          }
        >
          <Plus size={16} />
        </button>
        <button
          aria-label="Zoom out circuit"
          onClick={() =>
            manualCamera({
              ...shownCamera.current,
              zoom: shownCamera.current.zoom * 0.8,
            })
          }
        >
          <Minus size={16} />
        </button>
        <button
          aria-label="Pan circuit"
          aria-pressed={pan}
          onClick={() => {
            manualCamera(shownCamera.current);
            setPan(!pan);
          }}
        >
          <Move size={16} />
        </button>
        <button
          aria-label="Reset circuit view"
          onClick={() => changeMode("overview")}
        >
          <RotateCcw size={16} />
        </button>
      </div>
      {cameraMode === "pack" && <div className="monitor-pit-strip monitor-pack-strip" aria-label="Nearby drivers">
        <span>NEARBY DRIVERS</span>
        {pack.map(driver => <button key={driver.driverId} aria-pressed={driver.driverId === snapshot.selectedDriverId}
          aria-label={`Inspect ${driver.name}`} onClick={() => selectDriver(driver.driverId)}>
          <i style={{ background: driver.color }} />{driver.abbreviation} · P{driver.position}
        </button>)}
      </div>}
      <div className="monitor-inspection" aria-label="Inspected driver">
        <span
          className="monitor-driver-badge"
          style={{ borderColor: inspected.color, color: inspected.color }}
        >
          {inspected.abbreviation}
        </span>
        <div>
          <strong>{inspected.name}</strong>
          <small>
            {inspected.teamName} · P{inspected.position} · BOX{" "}
            {pit.boxes.find((b) => b.teamId === inspected.teamId)?.label}
            {snapshot.controlledDriverIds.includes(inspected.driverId)
              ? " · YOUR TEAM"
              : ""}
          </small>
        </div>
        <div className="monitor-inspection-stats">
          <b>
            {inspected.status === "retired"
              ? "DNF"
              : inspected.compound.toUpperCase()}
          </b>
          <small>{formatGap(inspected.gap)}</small>
        </div>
      </div>
      <div className="monitor-pit-strip">
        <span>PIT CONTROL</span>
        {pitDrivers.length ? (
          pitDrivers.map((d) => (
            <button
              key={d.driverId}
              onClick={() => {
                selectDriver(d.driverId);
                changeMode("pit");
              }}
            >
              <i style={{ background: d.color }} />
              {d.abbreviation} ·{" "}
              {d.pitPhase === "PIT_REQUESTED" || d.pitPhase === "PIT_COMMITTED"
                ? "BOX"
                : d.pitPhase === "PIT_WAIT"
                  ? "WAIT"
                : d.pitPhase === "PIT_SERVICE"
                  ? "SERVICE"
                  : "PIT"}{" "}
              · {d.compound[0].toUpperCase()}
            </button>
          ))
        ) : (
          <small>LANE CLEAR</small>
        )}
      </div>
      {overlap.length > 0 && (
        <p className="monitor-disclosure">
          SHARED BOX · Both teammates occupy one modeled service point. Queue
          delay is not modeled.
        </p>
      )}
      <div className="monitor-disclosure">
        <span>
          {raceSpanLaps === null ? "Finished cars remain at the line" : `Cumulative field span ${raceSpanLaps.toFixed(2)} laps`}
          {" · "}the map wraps each lap; nearby markers may be laps apart.
          Longitudinal distance and results remain engine-authoritative.
        </span>
        {onClassic && <button onClick={onClassic}>Classic geometry</button>}
      </div>
    </section>
  );
}

// Snapshot objects change at publication time. Marker DOM only needs identity,
// selection, phase/status or ranking updates; movement is sampled by the renderer.
type MarkerProps = {
  driver: SnapshotDriver;
  selected: boolean;
  managed: boolean;
  register: (id: string, node: SVGGElement | null) => void;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
};
const markerFields = [
  "driverId",
  "name",
  "teamName",
  "color",
  "abbreviation",
  "position",
  "pitPhase",
  "status",
  "corridor",
] as const;
const MonitorCar = memo(
  function MonitorCar({
    driver: d,
    selected,
    managed,
    register,
    onSelect,
    onHover,
  }: MarkerProps) {
    const registerMarker = useCallback((node: SVGGElement | null) => register(d.driverId, node), [d.driverId, register]);
    return (
      <g
        ref={registerMarker}
        className={`engine-car-marker monitor-car ${selected ? "is-selected" : ""} ${managed ? "is-managed" : ""}`}
        style={{ color: d.color, "--car-color": d.color } as CSSProperties}
        role="button"
        tabIndex={0}
        data-driver-id={d.driverId}
        data-authoritative-offset={d.corridor?.offset}
        data-corridor-target={d.corridor?.target}
        data-pit-phase={d.pitPhase}
        data-race-status={d.status}
        aria-label={`Select ${d.name}, P${d.position}, ${d.pitPhase}, ${d.status}`}
        onClick={() => onSelect(d.driverId)}
        onPointerEnter={() => onHover(d.driverId)}
        onPointerLeave={() => onHover(null)}
        onFocus={() => onHover(d.driverId)}
        onBlur={() => onHover(null)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(d.driverId);
          }
        }}
      >
        <title>{`${d.name} · ${d.teamName} · P${d.position}`}</title>
        <g className="monitor-car-body">
          <rect className="monitor-car-hit" x="-9" y="-5" width="18" height="10" rx="3" fill="transparent" />
          <path className="monitor-selection" d="M-9 -2V-5.5H-5M5 -5.5H9V-2M9 2V5.5H5M-5 5.5H-9V2"
            fill="none" stroke="#d8f6a5" vectorEffect="non-scaling-stroke" />
          <path className="monitor-battle-ring" d="M-5 -5.7H5M-5 5.7H5" fill="none"
            stroke="#e4c991" vectorEffect="non-scaling-stroke" />
          <rect
            x="-6.3"
            y="-4.2"
            width="3.4"
            height="2.4"
            rx=".5"
            fill="#03090d"
            stroke="#a6b5b2"
            strokeWidth=".3"
          />
          <rect
            x="-6.3"
            y="1.8"
            width="3.4"
            height="2.4"
            rx=".5"
            fill="#03090d"
            stroke="#a6b5b2"
            strokeWidth=".3"
          />
          <rect
            x="4.4"
            y="-4.2"
            width="2.7"
            height="2.3"
            rx=".4"
            fill="#03090d"
            stroke="#a6b5b2"
            strokeWidth=".3"
          />
          <rect x="4.4" y="1.9" width="2.7" height="2.3" rx=".4" fill="#03090d" stroke="#a6b5b2" strokeWidth=".3" />
          <path
            d="M-7.4 -2.9H-5V-2L0 -2.9L4.5 -1.2L8.2 -.65V.65L4.5 1.2L0 2.9L-5 2H-7.4Z"
            fill="currentColor"
            stroke="#dce8e1"
            strokeWidth=".65"
          />
          <path
            d="M7.5 -3.8V3.8M-7.4 -3.25V3.25"
            stroke="currentColor"
            strokeWidth="1.45"
          />
          <ellipse cx="-.65" cy="0" rx="1.75" ry="1.25" fill="#111d23" stroke="#d3e2d8" strokeWidth=".45" />
          <path d="M1.7 0H6" stroke="#e8f5e6" strokeWidth=".65" />
          {d.status === "retired" && (
            <path d="M-4 -4L4 4M-4 4L4 -4" stroke="#b8c5c8" strokeWidth="1.3" />
          )}
        </g>
        <g className="monitor-car-label" visibility="hidden">
          <rect x="-15" y="-8" width="30" height="16" rx="3" />
          <text textAnchor="middle" y="3.5">
            {d.abbreviation}
          </text>
        </g>
      </g>
    );
  },
  (a, b) =>
    a.selected === b.selected &&
    a.managed === b.managed &&
    a.register === b.register &&
    a.onSelect === b.onSelect &&
    a.onHover === b.onHover &&
    markerFields.every((key) => a.driver[key] === b.driver[key]),
);
