import { useEffect, useEffectEvent, useId, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { paceTeams } from "@/simulation/dynamics/pace-heat";
import type { raceFinish } from "./race-finish-model";
import { FinishLogoShower } from "./finish-logo-shower";
import { finishDuration } from "./finish-particles";
import styles from "./race-finish.module.css";

const titles = {
  winner: "Race winner.",
  podium: "Podium finish.",
  finish: "Race complete.",
  retired: "Session complete.",
};

export function RaceFinish({ result, team, circuit, onComplete }: {
  result: NonNullable<ReturnType<typeof raceFinish>>;
  team: ReturnType<typeof paceTeams>[number];
  circuit: string;
  onComplete: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const complete = useEffectEvent(onComplete);
  useEffect(() => {
    const dialog = ref.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced && dialog && !dialog.open) dialog.show();
    const duration = dialog?.dataset.outcome === "retired" ? 1800 : finishDuration;
    const timeout = window.setTimeout(() => complete(), reduced ? 0 : duration);
    return () => { window.clearTimeout(timeout); dialog?.close(); };
  }, []);

  return createPortal(<dialog className={styles.finish} ref={ref} aria-labelledby={title}
    data-outcome={result.outcome} style={{ "--team-finish": team.color } as CSSProperties}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); onComplete(); }
    }}>
    <FinishLogoShower outcome={result.outcome} circuit={circuit} />
    <div className={styles.card}>
      <div className={styles.flag} aria-hidden="true" />
      <p className={styles.circuit}>{circuit} <span aria-hidden="true">/</span> {team.name}</p>
      <h2 id={title}>{titles[result.outcome]}</h2>
      <div className={styles.positions}>
        {result.drivers.map(driver => <div key={driver.id}>
          <strong>{driver.retired ? "DNF" : `P${driver.position}`}</strong>
          <span>{team.drivers.find(entry => entry.driverId === driver.id)?.name}</span>
        </div>)}
      </div>
      <button type="button" className={styles.skip} onClick={onComplete}>Skip celebration <span aria-hidden="true">→</span></button>
    </div>
  </dialog>, document.body);
}
