// The website's motion helpers (prompt-entry/_components/motionBase.js).
import type { PointerEvent } from "react";

export const calm = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const EASE = {
  outExpo: "expo.out",
  outQuart: "power3.out",
  inQuart: "power3.in",
};

const zoomOf = (element: Element) =>
  (element as Element & { currentCSSZoom?: number }).currentCSSZoom || 1;

const track = (x: string, y: string) => (event: PointerEvent<HTMLElement>) => {
  const element = event.currentTarget;
  const box = element.getBoundingClientRect();
  const zoom = zoomOf(element);
  element.style.setProperty(x, `${(event.clientX - box.left) / zoom}px`);
  element.style.setProperty(y, `${(event.clientY - box.top) / zoom}px`);
};

/** The light that follows the pointer over a glass panel, and over a row. */
export const trackGlass = track("--gx", "--gy");
export const trackSpotlight = track("--mx", "--my");
