import { beforeEach, expect, test, vi } from "vitest";
import { core } from "./core";
import { CoreError } from "./core/client";
import { start } from "./project";
import { loadStart, useApp } from "./store";

vi.mock("./core", () => ({ core: { call: vi.fn() } }));
const call = vi.mocked(core.call);

beforeEach(() => useApp.setState(useApp.getInitialState()));

test("the start screen gets the version and the recent projects", async () => {
  const info = { version: "1.2.3", protocol: 1, os: "linux", arch: "x86_64", data_dir: "/data" };
  const recent = [{ name: "shop", root: "/shop", missing: false }];
  call.mockImplementation(async ({ cmd }) => (cmd === "app_info" ? info : recent) as never);
  await loadStart();
  expect(useApp.getState()).toMatchObject({ info, recent, notice: null });
});

test("a core that does not answer is reported, and the start screen still shows", async () => {
  call.mockRejectedValue(new CoreError("disconnected", "no core"));
  await start();
  expect(useApp.getState()).toMatchObject({ ready: true, notice: { text: "no core", error: true } });
});
