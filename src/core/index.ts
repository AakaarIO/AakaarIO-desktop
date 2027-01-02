import { isTauri } from "@tauri-apps/api/core";
import type { CoreClient } from "./client";
import { beforeCloseInApp, openInApp, pickInApp, tauriClient, type WebPage } from "./tauri";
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

/** The system's folder dialog. A browser has none that gives a path. */
export const pickFolder = isTauri() ? pickInApp : undefined;

/** Opens a page of aakaario.com outside the app. */
export const openWebsite = isTauri()
  ? openInApp
  : async (page: WebPage, item = "") => {
      const path =
        page === "orion"
          ? "workspace/crm"
          : page === "asset"
            ? `gallery?asset=${encodeURIComponent(item)}`
            : page;
      const address =
        page === "connect"
          ? await core.call({ cmd: "begin_sign_in" })
          : `https://aakaario.com/${path}`;
      window.open(address, "_blank", "noopener");
    };

/** Names the work to finish before the window closes. A browser does not wait for any. */
export const beforeClose = isTauri() ? beforeCloseInApp : undefined;
