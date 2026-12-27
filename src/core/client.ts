import type { Commands, Request, Stream, Streams } from "./bindings";

/** The only way the UI talks to the core. */
export interface CoreClient {
  call<C extends Request["cmd"]>(request: Extract<Request, { cmd: C }>): Promise<Commands[C]>;
  /** Returns a function that ends the subscription. */
  subscribe<S extends Stream["stream"]>(
    stream: Extract<Stream, { stream: S }>,
    onEvent: (event: Streams[S]) => void,
  ): () => void;
}
