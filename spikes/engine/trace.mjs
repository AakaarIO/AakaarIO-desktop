// Loaded with NODE_OPTIONS=--import: writes down every file the engine loads, to see how much
// of the install it needs.
import { appendFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  load(url, context, next) {
    if (url.startsWith("file:")) appendFileSync("/home/engine/loaded.txt", `${url.slice(7)}\n`);
    return next(url, context);
  },
});
