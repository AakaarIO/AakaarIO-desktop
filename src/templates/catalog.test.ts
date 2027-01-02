import { expect, test, vi } from "vitest";
import { rank, type Template } from "./catalog";

vi.mock("../core", () => ({ core: { call: vi.fn() } }));

const one = (id: string, category: string, prompt = "p") =>
  ({ id, category, prompt, name: id }) as Template;

test("the side panel shows saved and used templates first, then what fits the person", () => {
  const all = [
    one("crm", "CRM"),
    one("shop", "Stores"),
    one("blog", "Blogs"),
    one("shop2", "Stores"),
    one("empty", "Stores", ""),
  ];
  const groups = rank(all, ["shop"], [{ id: "blog", used: true, at: 2 }]);
  expect(groups.map((group) => [group.label, group.items.map((item) => item.id)])).toEqual([
    ["Saved", ["shop"]],
    ["Recently used", ["blog"]],
    // The other store comes before the CRM, which was first in the catalog.
    ["For you", ["shop2", "crm"]],
  ]);
  expect(rank(all, [], [])[0]!.label).toBe("Popular");
  // Nothing is shown twice, and a template without a description cannot be used.
  expect(rank(all, ["shop", "empty"], [{ id: "shop", used: false, at: 1 }])).toHaveLength(2);
});
