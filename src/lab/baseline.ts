import { core } from "../core";

/** For `scripts/baseline.py`: reports when the normal start screen was first painted. */
new PerformanceObserver((list, observer) => {
  const paint = list.getEntriesByName("first-contentful-paint")[0];
  if (!paint) return;
  observer.disconnect();
  const text = JSON.stringify({ first_paint: performance.timeOrigin + paint.startTime });
  core.call({ cmd: "lab_report", text }).catch(console.error);
}).observe({ type: "paint", buffered: true });
