import type { PhysicalHeat } from "./physical-heat.ts";

export function checkeredTime(heat: PhysicalHeat) {
  if (!heat.setup.endurance) return Infinity;
  return Math.min(Infinity, ...heat.drivers.map(driver =>
    driver.crossedLaps === heat.setup.laps && !driver.plan.withdrawn ? driver.finishUs ?? Infinity : Infinity));
}

export function finishLappedCars(before: PhysicalHeat, after: PhysicalHeat, inPit: (slot: number) => boolean) {
  const checkered = checkeredTime(after);
  if (!Number.isFinite(checkered)) return after;
  const startUs = before.tick * 100_000;
  const drivers = after.drivers.map((car, slot) => {
    const prior = before.drivers[slot];
    if (car.finishUs !== null || car.crossedLaps <= prior.crossedLaps || inPit(slot)) return car;
    const distance = car.pose.sMm - prior.pose.sMm;
    const finishUs = startUs + Math.round((car.crossedLaps * after.road.lapMm - prior.pose.sMm) / distance * 100_000);
    return finishUs >= checkered ? { ...car, finishUs, target: null } : car;
  });
  return { ...after, drivers };
}
