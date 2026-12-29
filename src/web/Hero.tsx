import gsap from "gsap";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./build.module.css";
import { useGlyphField } from "./glyphs";
import { calm, EASE } from "./motion";

/** "BuildIO", a letter at a time, so that the page can bring the letters in one after another. */
export function HeroWordmark() {
  const letter = (text: string, accent = false) => (
    <span
      className={`${styles.letter} ${accent ? styles.letterAccent : ""}`}
      data-anim="letter"
    >
      {text}
    </span>
  );
  return (
    <div className={styles.heroMark}>
      <h1 className={styles.wordmark} aria-label="BuildIO">
        <span className={styles.wordLine} aria-hidden="true">
          <span className={styles.letter} data-anim="letter">
            <span className={styles.letterLead}>B</span>
          </span>
          {letter("u")}
          <span className={styles.letter} data-anim="letter">
            ı<span className={styles.iDot} />
          </span>
          {letter("l")}
          {letter("d")}
          {letter("I", true)}
          {letter("O", true)}
        </span>
      </h1>
    </div>
  );
}

/** One sentence at a time; the next one rises in, word by word. */
export function RotatingLede({
  lines,
  interval = 5200,
}: {
  lines: string[];
  interval?: number;
}) {
  const [active, setActive] = useState(0);
  const stack = useRef<HTMLSpanElement>(null);
  const paused = useRef(false);
  const busy = useRef(false);
  const first = useRef(true);
  const words = (line: number) =>
    stack.current?.querySelectorAll(`[data-line="${line}"] [data-word]`) ?? [];

  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    gsap.fromTo(
      words(active),
      { yPercent: 60, opacity: 0, filter: "blur(4px)" },
      {
        yPercent: 0,
        opacity: 1,
        filter: "blur(0px)",
        duration: 0.55,
        stagger: 0.018,
        ease: EASE.outExpo,
        onComplete: () => void (busy.current = false),
      },
    );
  }, [active]);

  useEffect(() => {
    if (lines.length < 2 || calm()) return;
    const timer = setInterval(() => {
      if (paused.current || busy.current || document.hidden) return;
      busy.current = true;
      gsap.to(words(active), {
        yPercent: -50,
        opacity: 0,
        filter: "blur(4px)",
        duration: 0.3,
        stagger: 0.01,
        ease: EASE.inQuart,
        onComplete: () => setActive((line) => (line + 1) % lines.length),
      });
    }, interval);
    return () => clearInterval(timer);
  }, [active, interval, lines.length]);

  return (
    <p
      className={styles.lede}
      data-anim="fade"
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
    >
      <span className={styles.srOnly}>{lines[0]}</span>
      <span ref={stack} className={styles.ledeStack} aria-hidden="true">
        {lines.map((line, index) => (
          <span
            key={line}
            className={styles.ledeLine}
            data-line={index}
            data-active={index === active ? "true" : "false"}
          >
            {line.split(" ").map((word, at) => (
              <span key={at}>
                {at > 0 && " "}
                <span className={styles.ledeWord} data-word>
                  {word}
                </span>
              </span>
            ))}
          </span>
        ))}
      </span>
    </p>
  );
}

/** The symbols behind the page. `scroller` is what scrolls: the band at the top fades with it. */
export function ShellGlyphs({
  rootRef,
  scroller,
}: {
  rootRef: React.RefObject<HTMLElement | null>;
  scroller: React.RefObject<HTMLElement | null>;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const haze = useRef<HTMLDivElement>(null);
  useGlyphField(rootRef, canvas, haze, {
    idleRadius: 220,
    activeRadius: 300,
    hotAlpha: 0.36,
    wideAlpha: 0.14,
    follow: 0.06,
  });
  useEffect(() => {
    const scrolls = scroller.current;
    if (!scrolls) return;
    const update = () =>
      layer.current?.style.setProperty(
        "--top-a",
        Math.max(0, 1 - scrolls.scrollTop / 480).toFixed(3),
      );
    update();
    scrolls.addEventListener("scroll", update, { passive: true });
    return () => scrolls.removeEventListener("scroll", update);
  }, [scroller]);
  return (
    <div ref={layer} className={styles.fieldLayer} aria-hidden="true">
      <div ref={haze} className={styles.fieldHaze} />
      <canvas ref={canvas} className={styles.fieldCanvas} />
    </div>
  );
}
