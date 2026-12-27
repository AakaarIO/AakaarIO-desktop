import { type ErrorInfo, PROTOCOL_VERSION } from "./bindings";
import { CoreError, makeClient } from "./client";

interface Message {
  id: number;
  result?: unknown;
  error?: ErrorInfo;
  event?: unknown;
}

/** Talks to `aakaar serve`. Development only. */
export function wsClient(port: string, token: string) {
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const listeners = new Map<number, (event: unknown) => void>();
  /** The core's id of a stream, to the number of the request that opened it. */
  const opened = new Map<number, number>();
  let nextId = 1;
  let closed: CoreError | undefined;

  const query = `token=${token}&protocol=${PROTOCOL_VERSION}`;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/?${query}`);
  socket.binaryType = "arraybuffer";
  const open = new Promise<void>((resolve) => (socket.onopen = () => resolve()));
  socket.onclose = ({ reason }) => {
    const message = reason || "No connection to `aakaar serve`. Is it running, with this token?";
    closed = new CoreError("disconnected", message);
    for (const call of pending.values()) call.reject(closed);
    pending.clear();
  };
  socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
    if (typeof data !== "string") {
      // A stream of bytes: the id, then the data.
      const id = new DataView(data).getUint32(0, true);
      return listeners.get(id)?.(data.slice(4));
    }
    const { id, result, error, event } = JSON.parse(data) as Message;
    if (event !== undefined) return listeners.get(id)?.(event);
    const call = pending.get(id);
    pending.delete(id);
    if (error) call?.reject(new CoreError(error.code, error.message));
    else call?.resolve(result);
  };

  const ask = (id: number, message: object) =>
    new Promise((resolve, reject) => {
      if (closed) return reject(closed);
      pending.set(id, { resolve, reject });
      void open.then(() => {
        // Sending on a closed socket fails silently, and `onclose` has already run.
        if (!closed) socket.send(JSON.stringify({ id, ...message }));
      });
    });

  return makeClient({
    call: (request) => ask(nextId++, { type: "call", request }),
    async open(stream, onEvent) {
      // Events carry the number of the request, because they may come before its reply.
      const request = nextId++;
      listeners.set(request, onEvent);
      try {
        const id = (await ask(request, { type: "subscribe", stream })) as number;
        opened.set(id, request);
        return id;
      } catch (error) {
        listeners.delete(request);
        throw error;
      }
    },
    close(id) {
      listeners.delete(opened.get(id)!);
      opened.delete(id);
      void ask(nextId++, { type: "unsubscribe", stream: id }).catch(() => {});
    },
  });
}
