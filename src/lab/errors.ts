// A lab window has no developer tools in release builds, so show what went wrong on the page.
function show(...parts: unknown[]) {
  const line = document.createElement("pre");
  line.textContent = parts.map((part) => (part as Error)?.stack ?? String(part)).join(" ");
  document.body.prepend(line);
}
addEventListener("error", ({ message, error }) => show(message, error));
addEventListener("unhandledrejection", ({ reason }) => show("rejected:", reason));
console.error = show;

export {};
