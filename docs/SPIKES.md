# Phase 0 spike notes

**Links:** ← [Phase 0 cards](tasks/phase-0.md) · [Architecture](ARCHITECTURE.md) · [AI layer](AI-LAYER.md)

All numbers are from one machine: Linux (niri, Wayland), WebKitGTK 2.54.4, 12 cores, 11 GB RAM,
Tauri 2.13.1. macOS and Windows were not tested.

## Preview (P0-4)

**Question:** does a proxied dev server with hot reload work inside a sandboxed iframe in the
app's webview, isolated from the app?

**Answer: yes on Linux. Keep D8.** Two things must be handled (below), and the isolation has to
be tested again on macOS and Windows.

Tested in a release build (`tauri://localhost`, strict CSP) against a Vite 8 + React app, with
`sandbox="allow-scripts allow-forms allow-same-origin"`.

| Check | Result | Evidence |
|---|---|---|
| Page loads | Yes | 48–114 ms to the app's first script |
| Editing a component hot-reloads | Yes | Page state kept, no full reload |
| Hot-reload delay, file written to screen | **26–48 ms** | 24 edits over 4 runs, to the next frame drawn |
| A thrown error reaches the app | Yes | `error` and `unhandledrejection`, with file and line |
| `window.__TAURI__`, `__TAURI_INTERNALS__` | Not available | `undefined` in the iframe |
| `window.parent` contents | Not available | `SecurityError` for document, location and Tauri objects |
| Navigating the app window, opening windows | Blocked | `SecurityError`; `window.open` returns nothing |
| Mixed content (`tauri://` page, `http://127.0.0.1` frame) | Not blocked | Needs `frame-src http://127.0.0.1:*` in the CSP |

### What to know before Phase 2

1. **The iframe can reach Tauri's IPC entry points, and only Tauri's key stops it.** In
   WebKitGTK, `webkit.messageHandlers.ipc` and `ipc://localhost` answer to frames too. Five
   well-formed forged commands (no key, empty key, wrong key; both entry points) were refused.
   One would have replaced the proxy, and hot reload kept working, so it did not run. The key is
   random per launch and is only given to the main frame. So the isolation holds, but it rests
   on that key, not on the iframe. Keep these probes as a regression test for every Tauri
   upgrade.
2. **Tauri prints the real key to stderr when it gets a wrong one**, also in release builds. A
   page can trigger that. The app's own stderr must never reach a place the preview, the agent
   or a crash report can read.
3. **Do not set `backgroundColor` on the window.** WebKitGTK applies it to every frame, so a
   customer page without its own background shows black. It was removed from `tauri.conf.json`.
4. **The proxy checks the `Host` header.** It has to rewrite `Host` for the dev server, which
   disables the dev server's own protection against DNS rebinding, so the proxy does the check.
5. The bridge posts to `"*"`, and the app accepts messages only from that frame and that
   origin. The content is untrusted text.

**Not tested:** macOS, Windows, dev servers other than Vite, HTML that is streamed or has its
own CSP (which would block the injected script), service workers, cookies.

**Fallback cost:** not needed on Linux. If another OS fails, a child webview is the next step.
