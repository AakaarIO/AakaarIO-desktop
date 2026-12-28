import { expect, test } from "vitest";
import { inOrder, makeClient, type Transport } from "./client";

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("2,000 writes sent without waiting arrive in order", async () => {
  const arrived: string[] = [];
  let calls = 0;
  let underWay = 0;
  // Calls take different times, so two at once would overtake each other.
  const write = inOrder(async (data) => {
    expect(++underWay).toBe(1);
    await later((calls++ * 7) % 3);
    arrived.push(...data);
    underWay--;
  });
  const sent = Array.from({ length: 2000 }, (_, i) => String(i));
  const writes: Promise<void>[] = [];
  for (const [i, data] of sent.entries()) {
    writes.push(write(data));
    if (i % 50 === 0) await later(1); // Spread over many calls, as typing is.
  }
  await Promise.all(writes);
  expect(arrived).toEqual(sent);
  expect(calls).toBeGreaterThan(10);
});

test("a failed write is reported and the next one still goes", async () => {
  const write = inOrder(async ([data]) => {
    if (data === "bad") throw new Error("gone");
  });
  await expect(write("bad")).rejects.toThrow("gone");
  await expect(write("good")).resolves.toBeUndefined();
});

test("no event arrives before the subscription, and none after stop", async () => {
  let emit = (_: unknown) => {};
  const closed: number[] = [];
  const transport: Transport = {
    call: async () => null,
    async open(_stream, onEvent) {
      emit = onEvent;
      emit({ count: 1 });
      await later(5);
      emit({ count: 2 });
      return 9;
    },
    close: (id) => void closed.push(id),
  };
  const log: unknown[] = [];
  const events = (event: unknown) => log.push(event);
  const stream = await makeClient(transport).subscribe({ stream: "tick" }, events);
  log.push(`subscribed ${stream.id}`);
  await later(5);
  emit({ count: 3 });
  expect(log).toEqual(["subscribed 9", { count: 1 }, { count: 2 }, { count: 3 }]);
  stream.stop();
  stream.stop();
  emit({ count: 4 });
  expect(log).toHaveLength(4);
  expect(closed).toEqual([9]);
});
