import { Channel, invoke } from "@tauri-apps/api/core";
import type { ErrorInfo } from "./bindings";
import { CoreError, makeClient } from "./client";

const fail = (error: ErrorInfo | string) => {
  // A string is Tauri's own refusal, before the core has seen the call.
  if (typeof error === "string") throw new CoreError("internal", error);
  throw new CoreError(error.code, error.message);
};

export const tauriClient = makeClient({
  call: (request) => invoke("call", { request }).catch(fail),
  open: (stream, onEvent) =>
    invoke<number>("subscribe", { stream, channel: new Channel(onEvent) }).catch(fail),
  close: (id) => void invoke("unsubscribe", { id }).catch(() => {}),
});
