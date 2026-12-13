import type { PaceView } from "../experiments/pace/pace-protocol";

export function raceFinish(view: PaceView) {
  const result = view.unified?.result;
  if (!view.finished || view.mode === "Replay" || !result || view.rows.length === 0 ||
      !view.rows.every(row => row.retired || row.finishUs !== null)) return null;

  const drivers = result.team.flatMap(({ id }) => {
    const index = view.rows.findIndex(row => row.id === id);
    if (index < 0) return [];
    return [{ id, position: index + 1, retired: Boolean(view.rows[index].retired) }];
  });
  if (drivers.length !== 2) return null;
  const best = Math.min(...drivers.filter(driver => !driver.retired).map(driver => driver.position));
  const outcome = best === 1 ? "winner" : best <= 3 ? "podium" : best === Infinity ? "retired" : "finish";
  return { outcome, drivers } as const;
}
