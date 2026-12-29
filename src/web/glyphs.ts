// The website's field of symbols (hooks/useGlyphField.js): they shimmer all the time and light
// up around the pointer, or around a spot that drifts when nobody points.
import { type RefObject, useEffect } from "react";
import { calm } from "./motion";

const GLYPHS = "#$%&@*+=<>/\\{}[]();:~?!8B0#%&@$";
const CELL_W = 16;
const CELL_H = 21;

type Rgb = [number, number, number];
const MAIN: Rgb = [255, 107, 0];
const LIGHT: Rgb = [255, 179, 71];
const DEEP: Rgb = [227, 81, 0];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

interface Light {
  idleRadius: number;
  activeRadius: number;
  hotAlpha: number;
  wideAlpha: number;
  /** How fast the light catches up with the pointer: 0 to 1 a frame. */
  follow: number;
}

export function useGlyphField(
  rootRef: RefObject<HTMLElement | null>,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  hazeRef: RefObject<HTMLElement | null>,
  { idleRadius, activeRadius, hotAlpha, wideAlpha, follow }: Light,
) {
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const haze = hazeRef.current;
    const ctx = canvas?.getContext("2d");
    if (!root || !canvas || !ctx) return;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    const still = calm();

    let w = 0;
    let h = 0;
    let cols = 0;
    let rows = 0;
    let grid: string[] = [];
    const glyph = () => GLYPHS[(Math.random() * GLYPHS.length) | 0]!;

    const resize = () => {
      const box = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = box.width;
      h = box.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(w / CELL_W) + 1;
      rows = Math.ceil(h / CELL_H) + 1;
      grid = Array.from({ length: cols * rows }, glyph);
    };

    const pointer = { x: 0, y: 0, active: false };
    const spot = { x: 0, y: 0, r: 0 };

    const draw = (t: number) => {
      const tx = pointer.active
        ? pointer.x
        : w * (0.5 + 0.34 * Math.sin(t * 0.00031));
      const ty = pointer.active
        ? pointer.y
        : h * (0.42 + 0.18 * Math.sin(t * 0.00053 + 1.3));
      const speed = still ? 1 : follow;
      spot.x += (tx - spot.x) * speed;
      spot.y += (ty - spot.y) * speed;
      spot.r +=
        ((pointer.active ? activeRadius : idleRadius) - spot.r) *
        (still ? 1 : follow * 0.75);

      if (!still) {
        const changes = Math.max(1, (grid.length * 0.012) | 0);
        for (let k = 0; k < changes; k++)
          grid[(Math.random() * grid.length) | 0] = glyph();
      }

      ctx.clearRect(0, 0, w, h);
      ctx.font = "600 13px 'Geist Mono Variable', ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const near = spot.r * spot.r;
      const far = spot.r * 2.6 * (spot.r * 2.6);
      for (let row = 0; row < rows; row++) {
        const cy = row * CELL_H + CELL_H / 2;
        for (let col = 0; col < cols; col++) {
          const cx = col * CELL_W + CELL_W / 2;
          const d2 = (cx - spot.x) ** 2 + (cy - spot.y) ** 2;
          const hot = Math.exp(-d2 / near);
          const wide = Math.exp(-d2 / far);
          const alpha = wideAlpha * wide + hotAlpha * hot;
          if (alpha < 0.03) continue;
          let rgb = mix(DEEP, MAIN, Math.min(1, wide * 1.2));
          if (hot > 0.35) rgb = mix(rgb, LIGHT, (hot - 0.35) / 0.65);
          ctx.fillStyle = `rgba(${rgb[0] | 0}, ${rgb[1] | 0}, ${rgb[2] | 0}, ${Math.min(1, alpha).toFixed(3)})`;
          ctx.fillText(grid[row * cols + col]!, cx, cy);
        }
      }
      haze?.style.setProperty("--fx", `${spot.x}px`);
      haze?.style.setProperty("--fy", `${spot.y}px`);
    };

    let frame = 0;
    let running = false;
    let last = 0;
    const loop = (t: number) => {
      frame = requestAnimationFrame(loop);
      if (t - last < 33) return; // About 30 a second is plenty for a shimmer.
      last = t;
      draw(t);
    };
    const start = () => {
      if (running || still) return;
      running = true;
      frame = requestAnimationFrame(loop);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(frame);
    };

    const onMove = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
      pointer.active = true;
      if (still) draw(performance.now());
    };
    const onLeave = () => {
      pointer.active = false;
    };

    resize();
    spot.x = w / 2;
    spot.y = h * 0.42;
    spot.r = idleRadius;
    draw(performance.now());

    const sized = new ResizeObserver(() => {
      resize();
      draw(performance.now());
    });
    sized.observe(canvas);
    // Nothing is drawn while the field is out of sight, or the window is.
    const seen = new IntersectionObserver(([entry]) =>
      entry?.isIntersecting ? start() : stop(),
    );
    seen.observe(root);
    const shown = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", shown);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    return () => {
      stop();
      sized.disconnect();
      seen.disconnect();
      document.removeEventListener("visibilitychange", shown);
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
    };
  }, [
    rootRef,
    canvasRef,
    hazeRef,
    idleRadius,
    activeRadius,
    hotAlpha,
    wideAlpha,
    follow,
  ]);
}
