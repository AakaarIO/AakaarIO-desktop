import type { CoreClient } from "./client";
import { tauriClient } from "./tauri";

export const core: CoreClient = tauriClient;
