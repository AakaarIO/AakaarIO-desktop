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

## Streams (P0-6)

**Question:** can channels carry terminal output and agent events without freezing the UI?

**Answer: yes.** Keep Tauri channels, xterm.js and `portable-pty`.

Measured in a release build, two full runs, `/bin/sh` in the terminal, a 100 MB text file.
Both runs are shown where they differ.

| Frame | Renderer | `cat` 100 MB | Frames per second | Slowest frame | Ctrl-C to prompt |
|---|---|---|---|---|---|
| **4 ms** | WebGL | **1.5 s** | 59–60 | 31–37 ms | 10–14 ms |
| 16 ms | WebGL | 2.6–2.7 s | 61–64 | 53–60 ms | 20–26 ms |
| 33 ms | WebGL | 3.3–3.4 s | 71–72 | 47–59 ms | 27–48 ms |
| 16 ms | DOM | 2.5–2.8 s | 61–64 | 53–58 ms | 25–27 ms |

- **Input stayed responsive.** A keystroke is on screen after 3 ms (worst 4 ms) when the
  terminal is idle, and Ctrl-C works in the middle of the flood. Typing *during* the flood was
  not measured separately.
- **Best frame size: 4 ms for the terminal**, the fastest on every measure. The first output
  after a pause is sent at once, so the frame size does not affect typing.

| 10,000 events per second | Arrived | Messages per second | Delay, median / worst | Frames per second | Slowest frame |
|---|---|---|---|---|---|
| Batched in 16 ms frames | 9,975 | 63 | 2.7 / 11.6 ms | 62 | 24–25 ms |
| One by one | 9,998 | 9,998 | under 1 / 10.1 ms | 60 | 28–30 ms |

Batching is not needed to survive this rate, but it costs nothing visible, so keep 16 ms frames
for events. The clock in the page has 1 ms resolution. The page only counted the events and
showed the latest; rendering real agent output will cost more.

**Memory** (app and WebKit processes, shared memory counted once): 361 MB with a terminal open,
462–518 MB at the peak. The core itself stayed at 134–135 MB, so output does not pile up there.

### What to know before Phase 1

1. **Flow control is required.** The UI acknowledges what it has drawn; the core stops reading
   the shell when 1 MB is outstanding. A test holds this limit.
2. **Closing kills everything in the shell's session**, tested with a background job and a
   child that ignores the hang-up signal. A child that starts its *own* session escapes. This
   needs cgroups (Linux) or job objects (Windows). The clean-up is Linux-only for now.
3. **`freezePrototype` must stay off.** With it, xterm does not load at all ("Attempted to
   assign to readonly property").
4. **The CSP blocks xterm's inline styles.** The WebGL renderer looks right without them. The
   DOM fallback was only timed, not looked at. If it is needed, `style-src` must be relaxed.
5. `rustix::process::getsid` must not be used to scan processes: it builds an invalid value for
   kernel threads. The core reads `/proc` instead.
6. Automated tests must never use the person's own shell: start-up wizards there read input.
7. **Fast input can arrive out of order.** Tauri runs calls at the same time, so they overtake
   each other: of 2,000 letters sent without waiting, 0 to 95 landed in the wrong place (six
   runs). Sending each one after the last is done gave 0 in three runs, at 0.2 ms per letter.
   Terminal input, language servers and anything else where order matters must do this. The
   lab uses `src/lab/inOrder.ts`; `?lab=terminal&order=1` repeats the test.
