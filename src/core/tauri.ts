import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { ErrorInfo } from "./bindings";
import { CoreError, makeClient } from "./client";

const fail = (error: ErrorInfo | string) => {
  // A string is Tauri's own refusal, before the core has seen the call.
  if (typeof error === "string") throw new CoreError("internal", error);
  throw new CoreError(error.code, error.message);
};

/** Resolves with the folder's path, or null if the person chose none. */
export const pickInApp = () => invoke<string | null>("pick_folder").catch(fail);

/** Pages of the website that open in the person's browser. */
/** `connect` is the page that signs this app in. `asset` is one asset of the Gallery, by its id. */
export type WebPage = "signup" | "connect" | "asset" | "deployer" | "maintenance" | "orion";

export const openInApp = (page: WebPage, item?: string) =>
  invoke<void>("open_website", { page, item }).catch(fail);

/** The window closes if the work says it may, or after two seconds without an answer. */
export const beforeCloseInApp = (work: () => Promise<boolean>) => {
  const patience = () => new Promise<boolean>((done) => setTimeout(done, 2000, true));
  void getCurrentWindow().onCloseRequested(async (event) => {
    if (!(await Promise.race([work(), patience()]))) event.preventDefault();
  });
};

export const tauriClient = makeClient({
  call: (request) => invoke("call", { request }).catch(fail),
  open: (stream, onEvent) =>
    invoke<number>("subscribe", { stream, channel: new Channel(onEvent) }).catch(fail),
  close: (id) => void invoke("unsubscribe", { id }).catch(() => {}),
});
