import { expect, test, vi } from "vitest";
import type { Tick } from "./core/bindings";
import type { CoreClient } from "./core/client";
import { useApp } from "./store";

const info = { version: "1.2.3", protocol: 1, os: "linux", arch: "x86_64", data_dir: "/data" };

function fakeCore(answers: { call?: Error; subscribe?: Error }) {
  let emit: (event: Tick) => void = () => {};
  const stop = vi.fn();
  const core = {
    call: async () => (answers.call ? Promise.reject(answers.call) : info),
    async subscribe(_stream: object, onEvent: (event: Tick) => void) {
      if (answers.subscribe) throw answers.subscribe;
      emit = onEvent;
      return { id: 1, stop, write: async () => {} };
    },
  } as unknown as CoreClient;
  return { core, stop, tick: (count: number) => emit({ count }) };
}

test("shows what the core sends and disconnects", async () => {
  const { core, stop, tick } = fakeCore({});
  const disconnect = useApp.getState().connect(core);
  await vi.waitFor(() => expect(useApp.getState().info).toEqual(info));
  tick(1);
  tick(2);
  expect(useApp.getState().tick).toBe(2);
  disconnect();
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

test("reports a failed call and a stream that cannot start", async () => {
  useApp.getState().connect(fakeCore({ call: new Error("no core") }).core);
  await vi.waitFor(() => expect(useApp.getState().error).toBe("no core"));
  useApp.getState().connect(fakeCore({ subscribe: new Error("no stream") }).core);
  await vi.waitFor(() => expect(useApp.getState().error).toBe("no stream"));
});
