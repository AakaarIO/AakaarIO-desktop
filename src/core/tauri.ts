import { Channel, invoke } from "@tauri-apps/api/core";
import type { CoreClient } from "./client";

export const tauriClient: CoreClient = {
  call: (request) => invoke("call", { request }),
  subscribe(stream, onEvent) {
    const channel = new Channel<Parameters<typeof onEvent>[0]>(onEvent);
    const id = invoke<number>("subscribe", { stream, channel });
    id.catch((error) => console.error(`subscribe ${stream.stream}:`, error));
    return () => {
      channel.onmessage = () => {};
      id.then((id) => invoke("unsubscribe", { id })).catch(() => {});
    };
  },
};
