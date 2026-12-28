const mac = navigator.platform.startsWith("Mac");

/** Writes a key press the way actions do: "Mod+Shift+P". "Mod" is Ctrl, or Cmd on a Mac. */
export function keyOf(event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">) {
  const parts: string[] = [];
  if (mac ? event.metaKey : event.ctrlKey) parts.push("Mod");
  if (mac ? event.ctrlKey : event.metaKey) parts.push(mac ? "Ctrl" : "Meta");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  // On a Cyrillic or Greek keyboard, a shortcut is the key where the Latin letter would be.
  if (key.length === 1 && key > "~" && event.code.startsWith("Key")) key = event.code.slice(3);
  return [...parts, key].join("+");
}

/** Ctrl and a letter, which means something to every shell. On a Mac, Cmd means nothing to it. */
export const isShellKey = (key: string) => !mac && /^Mod\+[A-Z]$/.test(key);

const NAMES: Record<string, string> = mac
  ? { Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃", Delete: "⌦" }
  : { Mod: "Ctrl", Delete: "Del" };

/** The same key as the person reads it: "Ctrl+Shift+P", or "⌘⇧P" on a Mac. */
export const showKey = (key: string) =>
  key
    .split("+")
    .map((part) => NAMES[part] ?? part)
    .join(mac ? "" : "+");
