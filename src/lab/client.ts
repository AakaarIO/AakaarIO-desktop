import { core } from "../core";
import type { Subscription } from "../core/client";
import type { LabCommands, LabRequest, LabStream, LabStreams } from "./bindings";

interface LabClient {
  call<C extends LabRequest["cmd"]>(request: Extract<LabRequest, { cmd: C }>): Promise<LabCommands[C]>;
  subscribe<S extends LabStream["stream"]>(
    stream: Extract<LabStream, { stream: S }>,
    onEvent: (event: LabStreams[S]) => void,
  ): Promise<Subscription>;
}

/** The same connection as `core`, with the commands that only a lab build of the core knows. */
export const lab = core as unknown as LabClient;
