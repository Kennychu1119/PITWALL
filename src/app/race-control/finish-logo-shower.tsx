import { useId, type CSSProperties } from "react";
import circuits from "@/components/landing/circuits.json";
import { finishParticles, type FinishOutcome } from "./finish-particles";
import styles from "./race-finish.module.css";

const outlines = new Map(circuits.map(({ name, points }) => {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const left = Math.min(...xs), top = Math.min(...ys);
  return [name, {
    viewBox: [left - 18, top - 18, Math.max(...xs) - left + 36, Math.max(...ys) - top + 36].join(" "),
    path: "M" + points.map(point => point.join(" ")).join("L") + "Z",
  }] as const;
}));

export function FinishLogoShower({ outcome, circuit }: { outcome: FinishOutcome; circuit: string }) {
  const prefix = useId();
  const particles = finishParticles(outcome);
  const outline = outlines.get(circuit);
  if (!particles.length) return null;
  const id = (symbol: string) => prefix + "-" + symbol;

  return <div className={styles.shower} aria-hidden="true">
    <svg className={styles.symbols} width="0" height="0" focusable="false">
      <defs>
        <linearGradient id={id("sheen")} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fcfff2" stopOpacity=".8" />
          <stop offset="55%" stopColor="#fcfff2" stopOpacity="0" />
          <stop offset="100%" stopColor="#fcfff2" stopOpacity=".12" />
        </linearGradient>
        <mask id={id("kenny-shape")} maskContentUnits="userSpaceOnUse" style={{ maskType: "alpha" }}>
          <image href="/branding/kenny-monogram.svg" width="24" height="24" />
        </mask>
        <symbol id={id("pitwall")} viewBox="-6 -1 36 24">
          {/* Exact 6 px blades, 3 px gaps, 13/18/22 px heights and −24° skew from .brand-mark. */}
          <path d="M0 9h6v13H0z M9 4h6v18H9z M18 0h6v22h-6z"
            transform="translate(4.8985) skewX(-24)" />
        </symbol>
        <symbol id={id("kenny")} viewBox="0 0 24 24">
          <rect width="24" height="24" mask={`url(#${id("kenny-shape")})`} />
        </symbol>
        <symbol id={id("flag")} viewBox="0 0 24 24">
          <path d="M4 22V3l15 2v12L6 15v7z M6 5v3l4 .5v-3z M10 8.5v3l4 .5V9z M6 11v2l4 .5v-2z M14 6v3l3 .5v-3z M14 12v2.5l3 .5v-2.5z"
            fillRule="evenodd" />
        </symbol>
        <symbol id={id("car")} viewBox="0 0 24 24">
          <path d="M10 2h4l.7 5H17V5h4v5h-4v-.5h-2l1 5.5h1v-1h4v6h-4v-2h-2l-.5 2H19v2H5v-2h4.5L9 18H7v2H3v-6h4v1h1l1-5.5H7v.5H3V5h4v2h2.3z M11 11l-1 5h4l-1-5z"
            fillRule="evenodd" />
        </symbol>
        <symbol id={id("tyre")} viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="3.5" />
          <circle cx="12" cy="12" r="3.2" />
        </symbol>
        <symbol id={id("energy")} viewBox="0 0 24 24">
          <path d="M14.8 2 4.5 13.2h6L9.3 22 20 10.1h-6.4z" />
        </symbol>
        {outline && <symbol id={id("circuit")} viewBox={outline.viewBox}>
          <path d={outline.path} fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </symbol>}
      </defs>
    </svg>
    {particles.map((particle, index) => {
      const symbol = particle.symbol === "circuit" && !outline ? "pitwall" : particle.symbol;
      return <svg key={index} focusable="false" className={styles.logo}
        data-logo={symbol} data-mobile={particle.mobile} data-tone={particle.tint}
        data-depth={particle.foreground ? "near" : "far"} viewBox="0 0 48 48"
        style={{
          "--left": `${particle.left}%`,
          "--top": `${particle.top}dvh`,
          "--size": `${particle.size}px`,
          "--delay": `${particle.delay}ms`,
          "--duration": `${particle.duration}ms`,
          "--rotation": `${particle.rotation}deg`,
          "--turn": `${particle.turn}deg`,
          "--drift": `${particle.drift}px`,
          "--travel": `${particle.travel}dvh`,
          "--opacity": particle.opacity,
        } as CSSProperties}>
        <use href={`#${id(symbol)}`} width="48" height="48" fill="currentColor" />
        {particle.foreground && symbol !== "circuit" && symbol !== "tyre" &&
          <use href={`#${id(symbol)}`} width="48" height="48" fill={`url(#${id("sheen")})`} opacity=".32" />}
      </svg>;
    })}
  </div>;
}
