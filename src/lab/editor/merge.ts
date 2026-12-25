import { getChunks, unifiedMergeView } from "@codemirror/merge";
import { sleep } from "../terminal/measure";
import { mount, setups } from "./mount";

const before = `export function total(prices: number[]) {
  let sum = 0;
  for (let i = 0; i < prices.length; i++) {
    sum += prices[i];
  }
  return sum;
}

export function label(name: string) {
  return "Item: " + name;
}

export function price(value: number) {
  return "$" + value;
}
`;

const after = `export function total(prices: number[]) {
  return prices.reduce((sum, price) => sum + price, 0);
}

export function label(name: string) {
  return \`Item: \${name}\`;
}

export function price(value: number) {
  return "$" + value.toFixed(2);
}
`;

/** A sample change, with accept and reject on every chunk. */
export function showMerge(host: HTMLElement) {
  const { view, root, close } = mount(host, after, [
    setups.full,
    unifiedMergeView({ original: before }),
  ]);
  const chunks = () => getChunks(view.state)?.chunks.length;

  /** Presses the first accept button, then the first reject button that is left. */
  async function tryButtons() {
    const counts = [chunks()];
    for (const name of ["accept", "reject"]) {
      const button = root.querySelector(`.cm-chunkButtons button[name=${name}]`);
      button?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      await sleep(100);
      counts.push(chunks());
    }
    const text = view.state.doc.toString();
    return {
      merge_chunks: counts,
      accepted_kept: text.includes("prices.reduce"),
      rejected_restored: text.includes('"Item: " + name'),
    };
  }
  return { close, tryButtons };
}
