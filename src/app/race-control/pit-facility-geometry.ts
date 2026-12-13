import {
  physicalPitRoute,
  pitBoxMm,
  pitPath,
  PIT_BOX_ORDER,
} from "../../simulation/dynamics/physical-pit-route.ts";
import {
  samplePhysicalTrack,
  type PhysicalTrack,
} from "../../simulation/dynamics/physical-track.ts";
import { pathThrough, type Point } from "./monitor-geometry.ts";

export function pitFacilityGeometry(track: PhysicalTrack) {
  const route = physicalPitRoute(track);
  const entry = { start: route.entryStartMm, d: 0, slope: 0 };
  function frame(station: number, box = Infinity) {
    const p = samplePhysicalTrack(track, (route.anchorMm ?? 0) + station);
    const d = pitPath(station, box, entry, true, route).d;
    const point: Point = [
      (p.xMm + d * p.nx) / 1000,
      -(p.yMm + d * p.ny) / 1000,
    ];
    const heading = -p.headingRad;
    return { point, heading, nx: p.nx, ny: -p.ny };
  }
  const divider = Array.from({ length: 112 }, (_, i) => {
    const station =
      route.entryStartMm + ((route.exitMm - route.entryStartMm) * i) / 111;
    return {
      ...frame(station),
      offset: pitPath(station, Infinity, entry, true, route).d / 1000,
    };
  });
  function segment(start: number, end: number, box = Infinity) {
    const count = Math.ceil((end - start) / 4000);
    return Array.from(
      { length: count + 1 },
      (_, i) => frame(start + ((end - start) * i) / count, box).point,
    );
  }
  const connectors = [
    segment(route.entryStartMm, route.laneStartMm),
    segment(route.laneStartMm, route.holdMm),
    segment(route.holdMm, route.exitMm),
  ];
  const footprint = connectors.flat();
  const bays = PIT_BOX_ORDER.map((team, i) => {
    const station = pitBoxMm(team);
    const bay = frame(station, station);
    const [x, y] = bay.point;
    for (const dx of [-15, 15])
      footprint.push([
        x + 38 * bay.nx + dx * Math.cos(bay.heading),
        y + 38 * bay.ny + dx * Math.sin(bay.heading),
      ]);
    return {
      ...bay,
      team,
      number: i + 1,
      approach: pathThrough(segment(station - 42000, station + 28000, station)),
    };
  });
  return {
    footprint,
    divider,
    laneOffset: route.laneOffsetMm / 1000,
    bays,
    roads: connectors.map((points) => pathThrough(points)),
    gates: [frame(route.entryStartMm), frame(route.exitMm)],
    arrows: [route.laneStartMm, route.holdMm].map((s) => frame(s)),
  };
}
export type PitFacilityGeometry = ReturnType<typeof pitFacilityGeometry>;

export function pitRoadWidth(scale: number, detail: boolean) {
  return Math.max(7, (detail ? 11 : 8) / scale);
}

export function pitSeparation(
  model: PitFacilityGeometry,
  scale: number,
  trackWidth: number,
  detail: boolean,
) {
  const main: Point[] = [];
  const lane: Point[] = [];
  const outer: Point[] = [];
  const inner: Point[] = [];
  const mainRadius = Math.max(14, (trackWidth + 5) / (2 * scale));
  const laneRadius = pitRoadWidth(scale, detail) / 2 + 2 / scale;
  for (const {
    point: [x, y],
    nx,
    ny,
    offset,
  } of model.divider) {
    const alongNormal = (d: number): Point => [x + d * nx, y + d * ny];
    // Fade the separator out as the entry and exit join the main road.
    const transition = Math.min(
      1,
      Math.max(0, (offset / model.laneOffset - 0.12) / 0.7),
    );
    const split = transition * transition * (3 - 2 * transition);
    const halfGap = Math.min(offset * 0.23, 1.25 / scale);
    const halfOffset = offset / 2;
    main.push(
      alongNormal(
        (mainRadius - offset) * (1 - split) - (halfOffset + halfGap) * split,
      ),
    );
    lane.push(
      alongNormal(-laneRadius * (1 - split) - (halfOffset - halfGap) * split),
    );
    outer.push(alongNormal(mainRadius + laneRadius));
    inner.push(alongNormal(-mainRadius - laneRadius));
  }
  return {
    mainCut: pathThrough([...main, ...outer.reverse()], true),
    laneCut: pathThrough([...lane, ...inner.reverse()], true),
  };
}
