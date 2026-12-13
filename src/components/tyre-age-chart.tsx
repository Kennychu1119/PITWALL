import type { Driver, RaceState } from "@/domain/race";
import { driverSnapshot } from "@/simulation/demo-controller";

export function TyreAgeChart({
  driver,
  state,
}: {
  driver: Driver;
  state: RaceState;
}) {
  const ages = Array.from(
    { length: state.lap },
    (_, index) => driverSnapshot(driver, { ...state, lap: index + 1 }).age,
  );
  const scale = Math.max(20, ...ages);
  const points = ages
    .map(
      (age, index) => `${24 + (index / 52) * 208},${66 - (age / scale) * 48}`,
    )
    .join(" ");
  return (
    <figure className="age-chart">
      <figcaption>
        TYRE AGE HISTORY <span>SCRIPTED</span>
      </figcaption>
      <svg
        viewBox="0 0 244 86"
        role="img"
        aria-label={`Scripted tyre age through lap ${state.lap}; current age ${ages.at(-1)} laps. No performance forecast.`}
      >
        <path
          d="M24 18H232 M24 42H232 M24 66H232"
          fill="none"
          stroke="#374238"
          strokeDasharray="3 4"
        />
        <polyline
          points={points}
          fill="none"
          stroke="#c1f27b"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <g fill="#a3b29b" fontSize="8" fontFamily="Consolas, monospace">
          <text x="2" y="21">
            {scale}
          </text>
          <text x="7" y="69">
            0
          </text>
          <text x="24" y="81">
            L1
          </text>
          <text x="212" y="81">
            L53
          </text>
        </g>
      </svg>
    </figure>
  );
}
