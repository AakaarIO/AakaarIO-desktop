import { expect, test, vi } from "vitest";
import type { Tick } from "./core/bindings";
import type { CoreClient } from "./core/client";
import { useApp } from "./store";

const info = { version: "1.2.3", os: "linux", arch: "x86_64", data_dir: "/data" };

function fakeCore(call: () => Promise<unknown>) {
  let emit: (event: Tick) => void = () => {};
  const stop = vi.fn();
  const core = {
    call,
    subscribe(_stream: object, onEvent: (event: Tick) => void) {
      emit = onEvent;
      return stop;
    },
  } as CoreClient;
  return { core, stop, tick: (count: number) => emit({ count }) };
}

test("shows what the core sends and disconnects", async () => {
  const { core, stop, tick } = fakeCore(async () => info);
  const disconnect = useApp.getState().connect(core);
  await vi.waitFor(() => expect(useApp.getState().info).toEqual(info));
  tick(1);
  tick(2);
  expect(useApp.getState().tick).toBe(2);
  disconnect();
  expect(stop).toHaveBeenCalledOnce();
});

test("reports a failed call", async () => {
  const { core } = fakeCore(async () => Promise.reject("no core"));
  useApp.getState().connect(core);
  await vi.waitFor(() => expect(useApp.getState().error).toBe("no core"));
});
