import { attach } from "./documents";

/** Puts the one editor on the page. */
export default function TextView() {
  return <div ref={(element) => element && attach(element)} className="h-full" />;
}
