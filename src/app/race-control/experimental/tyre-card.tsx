import type { TyreCompound } from "@/domain/simulation";
import type { CompoundCode } from "@/simulation/dynamics/tyre-model";
import styles from "./garage.module.css";

const characteristics = {
  soft: {
    description: "Fast warm-up and strong launch grip. Wears quickest under sustained push.",
    ratings: [5, 5, 5, 2],
  },
  medium: {
    description: "Balanced grip and wear. Keeps the opening stint flexible.",
    ratings: [4, 3, 4, 4],
  },
  hard: {
    description: "Takes longer to warm up. Holds performance over the longest stint.",
    ratings: [3, 2, 2, 5],
  },
} as const;

const metrics = ["Grip", "Wear", "Warm-up", "Stint"] as const;
const levels = ["Very low", "Low", "Moderate", "High", "Very high"] as const;

export function TyreCard({ compound, code, name, checked, onSelect }: {
  compound: TyreCompound;
  code: CompoundCode;
  name: "first" | "second";
  checked: boolean;
  onSelect: () => void;
}) {
  const { description, ratings } = characteristics[compound];
  const detailId = `tyre-${name}-${compound}`;
  return (
    <label className={styles.compound} data-compound={compound}>
      <input type="radio" name={name} value={compound} checked={checked} onChange={onSelect}
        aria-label={`${compound[0].toUpperCase()}${compound.slice(1)} ${code}`}
        aria-describedby={detailId} />
      <span className={styles.tyreChoice}>
        <span className={styles.tyreHead}>
          <span className={styles.sidewall} aria-hidden="true"><i /></span>
          <span><strong>{compound}</strong><small>{code}</small></span>
        </span>
        <span className={styles.tyreDescription} id={detailId}>{description}</span>
        <span className={styles.tyreStats}>
          {metrics.map((metric, index) => (
            <span key={metric} className={styles.rating}>
              <span>{metric}</span><span className={styles.ratingBar} aria-hidden="true">
                {levels.map((level, segment) => <i key={level} data-filled={segment < ratings[index]} />)}
              </span>
              <span className="sr-only">{levels[ratings[index] - 1]}</span>
            </span>
          ))}
        </span>
      </span>
    </label>
  );
}
