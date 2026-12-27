import type { CoreClient } from "./client";

interface Reply {
  id?: number;
  result?: unknown;
  error?: string;
  event?: unknown;
}

/** Talks to `aakaar serve`. Development only. */
export function wsClient(port: string, token: string): CoreClient {
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const listeners = new Map<number, (event: never) => void>();
  let nextId = 1;

  const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
  const open = new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onclose = () => {
      const error = new Error("No connection to `aakaar serve`. Is it running, with this token?");
      reject(error);
      for (const call of pending.values()) call.reject(error);
      pending.clear();
    };
  });
  open.catch(() => {});
  socket.binaryType = "arraybuffer";
  socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
    if (typeof data !== "string") {
      // A stream of bytes: the subscription id, then the data.
      const id = new DataView(data).getUint32(0, true);
      return listeners.get(id)?.(data.slice(4) as never);
    }
    const { id = 0, result, error, event } = JSON.parse(data) as Reply;
    if (event !== undefined) return listeners.get(id)?.(event as never);
    const call = pending.get(id);
    pending.delete(id);
    if (error === undefined) call?.resolve(result);
    else if (call) call.reject(new Error(error));
    else console.error("aakaar serve:", error);
  };
  const send = (message: object) => open.then(() => socket.send(JSON.stringify(message)));

  return {
    call(request) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
        send({ type: "call", id, request }).catch(reject);
      });
    },
    subscribe(stream, onEvent) {
      const id = nextId++;
      listeners.set(id, onEvent);
      send({ type: "subscribe", id, stream }).catch(() => {});
      return () => {
        listeners.delete(id);
        send({ type: "unsubscribe", id }).catch(() => {});
      };
    },
  };
}
