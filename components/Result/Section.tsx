import { m } from "framer-motion";
import type { ReactNode } from "react";
import { rise } from "@/lib/motion";
import styles from "./Result.module.scss";

type SectionProps = {
  title: string;
  icon?: ReactNode;
  /** The page's own look for this card, on top of the common one. */
  className?: string;
  children: ReactNode;
};

/** A titled card that rises in as part of its parent's stagger. */
export function Section({ title, icon, className, children }: SectionProps) {
  return (
    <m.section variants={rise} className={className ? `${styles.section} ${className}` : styles.section}>
      <h2 className={styles.sectionTitle}>
        {icon}
        {title}
      </h2>
      {children}
    </m.section>
  );
}
