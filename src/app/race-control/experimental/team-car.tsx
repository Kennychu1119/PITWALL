"use client";

import { useEffect, useState, type CSSProperties, type PointerEvent } from "react";
import styles from "./garage.module.css";

const liveries: Record<string, string> = {
  "f1-team-alpine": "alpine",
  "f1-team-aston_martin": "aston-martin",
  "f1-team-audi": "audi",
  "f1-team-cadillac": "cadillac",
  "f1-team-ferrari": "ferrari",
  "f1-team-haas": "haas",
  "f1-team-mclaren": "mclaren",
  "f1-team-mercedes": "mercedes",
  "f1-team-rb": "racing-bulls",
  "f1-team-red_bull": "red-bull",
  "f1-team-williams": "williams",
};

type Car = { teamId: string; name: string; color: string };
const chassis = "/landing/chassis-1536.webp";
const imageFor = (id: string) => liveries[id] ? `/garage/cars/${liveries[id]}.webp` : chassis;

function tilt(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const stage = event.currentTarget;
  const bounds = stage.getBoundingClientRect();
  stage.style.setProperty("--pitch", `${(0.5 - (event.clientY - bounds.top) / bounds.height) * 4}deg`);
  stage.style.setProperty("--yaw", `${((event.clientX - bounds.left) / bounds.width - 0.5) * 7}deg`);
}

export function TeamCar({ teamId, name, color }: Car) {
  const src = imageFor(teamId);
  const [display, setDisplay] = useState(() => ({
    current: { teamId, name, color, src },
    previous: null as (Car & { src: string }) | null,
  }));
  const { current, previous } = display;
  const visibleTeam = current.teamId;
  useEffect(() => {
    if (visibleTeam === teamId) return;
    const image = new Image();
    let cancelled = false;
    image.src = src;
    const reveal = (loaded: string) => {
      if (cancelled) return;
      setDisplay(({ current }) => ({
        current: { teamId, name, color, src: loaded },
        previous: matchMedia("(prefers-reduced-motion: reduce)").matches ? null : current,
      }));
    };
    void image.decode().then(() => reveal(src), () => reveal(chassis));
    return () => { cancelled = true; };
  }, [teamId, name, color, src, visibleTeam]);

  return (
    <figure className={styles.stage} style={{ "--team": current.color } as CSSProperties}>
      <span className={styles.bayLabel}><i aria-hidden="true" /> Livery preview</span>
      <div
        className={styles.carView}
        aria-busy={current.teamId !== teamId}
        onPointerMove={tilt}
        onPointerLeave={event => {
          event.currentTarget.style.removeProperty("--pitch");
          event.currentTarget.style.removeProperty("--yaw");
        }}
      >
        {previous && (
          <div key={previous.teamId} className={styles.carLayer} data-state="outgoing" aria-hidden="true"
            onAnimationEnd={() => setDisplay(state => state.previous === previous ? { ...state, previous: null } : state)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- Optimised local WebP with a retained exit frame. */}
            <img src={previous.src} alt="" />
          </div>
        )}
        <div key={current.teamId} className={styles.carLayer} data-state={previous ? "incoming" : "current"}>
          {/* eslint-disable-next-line @next/next/no-img-element -- Optimised local WebP, decoded before a team swap. */}
          <img
            src={current.src}
            alt={current.src === chassis ? "PITWALL concept chassis" : `${current.name} 2026 livery illustration`}
            decoding="async"
            fetchPriority={previous ? "auto" : "high"}
            onError={() => {
              if (current.src === chassis) return;
              setDisplay(state => state.current === current
                ? { ...state, current: { ...current, src: chassis } }
                : state);
            }}
          />
        </div>
      </div>
      <figcaption><strong>{current.name}</strong><span>{current.src === chassis ? "Concept chassis" : "2026 livery illustration"}</span></figcaption>
    </figure>
  );
}
