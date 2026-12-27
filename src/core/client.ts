import type { Commands, ErrorCode, Request, Stream, Streams } from "./bindings";

/** The only way the UI talks to the core. Failed calls reject with a `CoreError`. */
export interface CoreClient {
  call<C extends Request["cmd"]>(request: Extract<Request, { cmd: C }>): Promise<Commands[C]>;
  /**
   * Resolves once the stream is live and rejects if it cannot start. No event arrives before
   * it has resolved.
   */
  subscribe<S extends Stream["stream"]>(
    stream: Extract<Stream, { stream: S }>,
    onEvent: (event: Streams[S]) => void,
  ): Promise<Subscription>;
}

export interface Subscription {
  /** Names this stream in other commands. */
  readonly id: number;
  /** Input for whatever feeds the stream. Arrives in the order sent; no need to wait. */
  write(data: string): Promise<void>;
  stop(): void;
}

export class CoreError extends Error {
  constructor(
    readonly code: ErrorCode | "disconnected",
    message: string,
  ) {
    super(message);
  }
}

/** What a connection to the core has to provide; the rest is the same for all of them. */
export interface Transport {
  call(request: object): Promise<unknown>;
  /** Resolves with the stream's id. Events may come before that. */
  open(stream: object, onEvent: (event: unknown) => void): Promise<number>;
  close(id: number): void;
}

export function makeClient(transport: Transport): CoreClient {
  return {
    call: (request) => transport.call(request) as Promise<never>,
    async subscribe(stream, onEvent) {
      let live = true;
      let early: unknown[] | undefined = [];
      const deliver = (event: unknown) => live && onEvent(event as never);
      const id = await transport.open(stream, (event) => {
        if (early) early.push(event);
        else deliver(event);
      });
      // In a later task, so that the caller has the subscription first.
      setTimeout(() => {
        const events = early!;
        early = undefined;
        events.forEach(deliver);
      });
      return {
        id,
        write: inOrder((data) => transport.call({ cmd: "write", id, data })),
        stop() {
          if (!live) return;
          live = false;
          transport.close(id);
        },
      };
    },
  };
}

/**
 * Calls run at the same time and can overtake each other. This keeps one call under way at a
 * time; what is written meanwhile goes together in the next.
 */
export function inOrder(send: (data: string[]) => Promise<unknown>) {
  let last: Promise<unknown> = Promise.resolve();
  let next: { data: string[]; sent: Promise<void> } | undefined;
  return (data: string): Promise<void> => {
    if (!next) {
      const batch: string[] = [];
      const sent = last
        .catch(() => {})
        .then(() => {
          next = undefined;
          return send(batch);
        })
        .then(() => {});
      next = { data: batch, sent };
      last = sent;
    }
    next.data.push(data);
    return next.sent;
  };
}
