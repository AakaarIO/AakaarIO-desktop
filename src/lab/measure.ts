/** Records the gaps between animation frames: how smooth the window is while work goes on. */
export function watchFrames() {
  const gaps: number[] = [];
  let last = performance.now();
  let handle = requestAnimationFrame(function next(now) {
    gaps.push(now - last);
    last = now;
    handle = requestAnimationFrame(next);
  });
  return () => {
    cancelAnimationFrame(handle);
    gaps.push(performance.now() - last);
    return {
      fps: Math.round((1000 * gaps.length) / gaps.reduce((sum, gap) => sum + gap, 0)),
      p95_ms: percentile(gaps, 0.95),
      worst_ms: percentile(gaps, 1),
    };
  };
}

export function percentile(values: number[], part: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round((sorted[Math.ceil(sorted.length * part) - 1] ?? 0) * 10) / 10;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
