import { isTauri } from "@tauri-apps/api/core";
import type { CoreClient } from "./client";
import { tauriClient } from "./tauri";
import { wsClient } from "./ws";

/** In the app: Tauri. In a browser during development: the address `aakaar serve` prints. */
function connect(): CoreClient {
  if (import.meta.env.DEV && !isTauri()) {
    const [port = "", token = ""] = location.hash.replace("#core=", "").split(".");
    return wsClient(port, token);
  }
  return tauriClient;
}

export const core = connect();
