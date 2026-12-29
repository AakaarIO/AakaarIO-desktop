import { LogoMark } from "./Brand";
import styles from "./build.module.css";

/** The mark and "akaarIO" beside it. */
export function BrandWordmark() {
  return (
    <span className={styles.wordmarkSmall} aria-hidden="true">
      <LogoMark />
      <span className={styles.brandText}>
        akaar<span className={styles.wordmarkIo}>IO</span>
      </span>
    </span>
  );
}
