import type { ReactNode } from "react";
import styles from "./brand-credit.module.css";

const signature = "Engineered by Kenny";
type SignatureVariant = "landing" | "garage" | "inline";

export function BrandSignature({
  variant = "inline",
  className = "",
}: {
  variant?: SignatureVariant;
  className?: string;
}) {
  return (
    <span
      className={`${styles.signature} ${styles[variant]} ${className}`}
      role="img"
      aria-label={signature}
      tabIndex={variant === "inline" ? undefined : 0}
      translate="no"
    >
      <span className={styles.face} aria-hidden="true">
        <span className={styles.monogram} />
        <span className={styles.type}>
          <span className={styles.short}><strong>Kenny</strong></span>
          <span className={styles.full}>Engineered by <strong>Kenny</strong></span>
        </span>
      </span>
    </span>
  );
}

export function BrandLockup({
  children,
  variant = "inline",
}: {
  children: ReactNode;
  variant?: SignatureVariant;
}) {
  return (
    <div className={styles.lockup}>
      {children}
      <BrandSignature variant={variant} />
    </div>
  );
}

export function BrandColophon() {
  return <small className={styles.colophon} translate="no">{signature} · Est. 2026</small>;
}
