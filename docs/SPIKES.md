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

### Windows (P2-4)

Run on 2026-12-29 against the release app on Windows 11, WebView2, with a frame on
`http://127.0.0.1`. The app's own page sent the same requests as a control, and they worked.

**Answer: a frame is not enough on Windows. By the rule of P2-4 the preview is its own webview.**

| Check | Result |
|---|---|
| `call`, `subscribe`, `open_project`, closing the window, with the real key | Refused by the ACL, because the origin is not the app's. Nothing ran |
| The same through `window.ipc` and `chrome.webview` | Nothing ran |
| Wrong key, no key, a frame without `allow-same-origin` | Refused |
| Sending the frame to `http://tauri.localhost` | Blocked |
| `window.__TAURI_INTERNALS__` in the frame | **There, with the real key.** On WebView2 the start scripts run in every frame |
| `plugin:__TAURI_CHANNEL__\|fetch` with the real key | **Not refused.** Tauri leaves it out of the ACL |

The last two together leak. An event over 8 KB (1 KB for bytes) waits in Tauri for the page to
fetch it, under a number that counts up from 0 for each webview. The frame shares the app's
webview, so it can fetch first. While the app's page was busy for 500 ms, a hostile frame took the
results of 2 searches out of 3, and the app showed none. With an idle page it got nothing in 3.

**A webview of its own holds on Windows.** `show_preview` in `src-tauri/src/main.rs` (lab builds,
`AAKAAR_LAB_PREVIEW=<address>`) puts it in a child window, with `parent_raw`. That is a stable
part of Tauri, for Windows only. In a debug build: the same theft got nothing in 3 searches with
the page busy; commands with the real key were refused; the page could not open a window or leave
its origin; the child followed two resizes to the pixel; closing the app closed both. Not tested:
hiding it behind the palette and dialogs, its memory, the hot-reload delay, keyboard focus, two
screens with different scales, and the equivalent on Linux and macOS.

`backgroundColor` does not reach a frame here: a page without a background stays white. It is set
in `tauri.windows.conf.json` only.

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

## Editor (P0-5)

**Question:** is CodeMirror 6 fast enough on WebKitGTK, and does a language server work through
the core?

**Answer: keep CodeMirror 6, but it misses the typing budget.** Everything else works,
including the first-party language client. The budget is "every frame under 16 ms" while typing
in a 50,000-line file. We measured 21–23 ms for a typical key and 59 ms for the worst.

Release build, 75 Hz screen, dense TypeScript, two runs. "Key" is all the work in the frame
that handles one key: script, layout and paint.

| File | Load | Key, median / p95 / worst | Frames per second while typing | Slowest frame, scrolling / jumping |
|---|---|---|---|---|
| 50,000 lines (budget: 16 ms) | 79–86 ms | **21–23 / 35–36 / 59 ms** | 49–51 | 35–42 / 37–48 ms |
| 5 MB, 113,567 lines | 35–44 ms | 27 / 41–51 / 59–62 ms | 47 | 34–36 / 37–43 ms |
| 5 MB on one line | 27–44 ms | 26 / 30 / 41–53 ms | 48–49 | 31–40 / 15–16 ms |

### Why typing misses the budget

Key time in ms, median / worst, with parts of the editor left out (one run each):

| Setup | 200 lines | 50,000 lines | 50,000 lines in Chromium |
|---|---|---|---|
| Full editor | 18 / 27 | 21 / 64 | 16.5 / 37 |
| Without the language | 12 / 18 | 11 / 19 | 7 / 10 |
| Bare editor with the language | 15 / 26 | 18 / 55 | 16 / 30 |
| Bare editor | 9 / 14 | 8 / 13 | 6 / 9 |

- **It is the syntax highlighting, not the size of the file.** A 200-line file is nearly as slow.
- **It is not mainly WebKit.** Chromium on the same machine is also over 16 ms.
- **One cause is fixed.** WebKitGTK has no `requestIdleCallback`, so CodeMirror parsed in blocks
  of 100 ms and the worst key took 126–131 ms. `src/lab/editor/idle.ts` supplies it.

**Proposal for the budget:** median under 25 ms and worst under 60 ms per key, then tighten it
in Phase 1 by trying a lighter highlighter, or parsing in a worker. No other editor was tested.

### Language server

| Step, `typescript-language-server` 6.1.0 with TypeScript 6.0.3 | Time |
|---|---|
| Open the file until the first mistake is underlined | 621–694 ms |
| Fix the mistake until the underline is gone | 388–399 ms |
| Pointer on a name until the hover shows (includes CodeMirror's own 300 ms wait) | 313–331 ms |

Closing the window ended the server and its helpers.

### Size

The editor chunk is 200 KB gzipped (599 KB raw) and loads on demand. It holds the editor,
merge view, language client and TypeScript highlighting. The start-up JavaScript stays at 47 KB.

### What to know before Phase 1

1. **Projects on TypeScript 7 need a different server.** It has no `tsserver`, so
   `typescript-language-server` refuses to start with it alone. TypeScript 7 has its own
   (`tsc --lsp --stdio`), which answered a hover in 78 ms instead of about 850. But it reports
   mistakes only when asked, and CodeMirror's client never asks. We would write that part, or
   ship TypeScript 6 for the editor.
2. **Each editor lives in a shadow root.** There CodeMirror's styles pass our CSP; in the page
   itself they would be blocked. Real key presses work: typing, bracket closing, indent,
   selection, undo.
3. **CodeMirror underlines mistakes with a `data:` image, which the CSP blocks.** We draw the
   line with CSS instead. Other icons in its lint package may need the same.
4. **`subscribe` does not tell the UI when a stream is ready**, so the lab retries the first
   message. The real API should return a promise.
5. The relay accepts one server at a time and its path comes from an environment variable. Both
   are for the lab only.

## Engine (P0-8)

**Question:** can DeepSeek Harness be our engine: driven over ACP, using host tools over MCP,
pointed at endpoints we control, without sending anything elsewhere?

**Verdict: adopt, with the conditions below.** It did everything we need over ACP on the first
try. No model key was available, so real models and cache savings are **not run**.

Tested: `@deepseek-ai/dsh` 0.3.0-rc.4 (MIT; the newest version is a release candidate), Node
26.15.1 downloaded for the test, Linux. Code: `spikes/engine/`. A stand-in model returned
scripted tool calls. Each run had its own file system and a network with no way out.

### Conditions

1. **Ship a trimmed engine.** The full install is 822 MB and at least 218 MB to download. The
   packages it loads are 185 MB, and passed the same tests.
2. **Our sandbox must be the outer one, and must limit the network.** The engine's own sandbox
   stops writes outside the project, but its shell can reach any host, and can read every file
   the engine can see, without asking.
3. **Give it only short-lived tokens.** After the user approves one command with full access,
   that command can read the token from the engine's environment.
4. **Use our own profile, never the shipped one**, and keep the traffic test (question 7).
5. **Checkpoints must watch the disk.** File changes never pass through the ACP client.
6. **Raise the memory budget or start the engine late.** The engine needs 185–217 MB on top of
   the app's 306 MB, against 450 MB together.
7. **Pin the exact version**, as planned.

### The nine questions

Log excerpts are shortened.

| # | Question | Answer |
|---|---|---|
| 1 | Headless ACP from a managed Node, own home, no system Node? | **Yes** |
| 2 | MCP servers from the session, host tool end to end? | **Yes** |
| 3 | Permission requests over ACP, can the host deny? | **Yes**, but only for access beyond the project |
| 4 | Do file writes go through the client? | **No**, through its own file layer |
| 5 | Every adapter at our address, with our token? | **Yes** |
| 6 | Cache read on turn two? | **Not run** (no key). The request is built for it |
| 7 | What does it send on its own, can it be stopped? | **A lot by default; nothing with our profile** |
| 8 | Start, memory, size | 0.7 s, 185–217 MB, 52 MB to download when trimmed |
| 9 | How are skills found, per session? | By folder, **per process** or project, not per ACP session |

**1. Headless.** `run.sh $work aakaar hello h1`. `/usr/bin/node` was blocked and only the
engine's own home folder existed:

    {"ms":883,"initialized":{"protocolVersion":1,…,"agentInfo":{"name":"deepseek-harness-acp"…

**2. Host tool.** `run.sh $work aakaar tools t1`. The model sees it as `mcp__host__preview_status`:

    tool_call        {"title":"mcp__host__preview_status","status":"in_progress"}
    tool_call_update {"status":"completed", … "{\"state\":\"running\",\"url\":\"http://127.0.0.1:5173\" …

Tested over stdin/stdout, so the tool server ran inside the engine's sandbox. The real one must
reach the core; the engine says it supports MCP over HTTP, which was not tested.

**3. Permissions.** `run.sh $work aakaar permissions p1`: one allowed, two denied. Only the
allowed file existed afterwards.

    permission {"toolCall":{"toolCallId":"call_5"},"options":["allow-once","reject-once"]} → deny
    tool_call_update {"status":"failed", … "the user rejected escalating this command"

The request holds only the call's id, so the core must look up the command in the `tool_call`
before it. Edits, shell commands and network use inside the project run without any request.

**4. File writes.** The client offered no file methods, and writes still worked. The engine's
ACP package has no code for them (`grep -rE 'readTextFile|writeTextFile|fs/(read|write)_text_file' dsh-acp/src dsh-tool-fs/src`:
no match).
Unsaved editor text must be saved before a turn.

**5. Endpoints.** `run.sh $work adapters adapters a2`. The proxy compared each token with ours:

    POST /anthropic/v1/messages      x-api-key: <the token we set>
    POST /local/v1/chat/completions  authorization: <the token we set>
    POST /openai/v1/responses        authorization: <the token we set>
    POST /deepseek/v1/messages       x-api-key: <the token we set>

Full turns worked on all but OpenAI's own route: it uses the Responses format, which the
stand-in does not speak. DeepSeek's own adapter was sometimes missing from the model list after
switching to another model (`plans/switching.json` repeats it). The general adapters did not
have this problem.

**6. Caching.** Not run: vendor numbers need a key. In the logged requests, turn two repeats
turn one's system text, tools and messages exactly, and both carry cache markers after the
tools, the system text and the last message.

**7. Traffic.** 35 seconds idle, then two prompts. Contents were read with a test certificate.

| Profile | Hosts | Sent beyond the model request |
|---|---|---|
| Shipped `acp` | `api.deepseek.com`, from start-up | **The session log with the user's prompts**, 97 plugin names, a lasting user id, the system version |
| Shipped, uploads off (`quiet`) | `api.deepseek.com` | The lasting user id and session id, in headers |
| Ours (`aakaar`) | none but our endpoint | Nothing |

The session log is not telemetry and has its own switch. It goes with every request to
DeepSeek's own API, and still went with telemetry turned off (`profiles/telemetry-off`). The telemetry host
(`dsh-otel-collector.deepseeksvc.com`) was never contacted, as it waits for user feedback.

**8. Cost.** Median of five starts, files already in memory:

| | Full install | Trimmed |
|---|---|---|
| Start to first ACP reply | 698 ms | 670 ms |
| Start to first finished turn | 853 ms | 815 ms |
| Memory, idle / highest during turns | 185–197 / 217 MB | not measured / 216 MB |
| Packages on disk | 822 MB | 185 MB |
| Download, with Node (33 MB) | at least 251 MB | **52 MB** (budget 80) |

A first start from a cold disk was not measured.

**9. Skills.** The engine scans folders for `SKILL.md`: `.agents/skills` and `.dsh/skills` in the
project, the user's home, and folders named in the profile. ACP has no field for them. Our
profile turned the defaults off and named one folder: the host's skill loaded, and the one in the
project stayed hidden. Different skills per session need one engine process per session.

### Licences

| Install | Licences |
|---|---|
| Trimmed, 263 packages | MIT 236, Apache-2.0 13, ISC 7, BSD 6, BlueOak-1.0.0 1 |
| Full, extra | MPL-2.0 (LibreOffice kit), LGPL-3.0-or-later (`sharp-libvips`), Python-2.0, 0BSD and others |
| Rust test code | `agent-client-protocol` and `rmcp`: Apache-2.0 |

Exact versions are in `spikes/engine/package-lock.json`.

## Baselines (P0-7)

`python3 scripts/baseline.py` builds the app and prints this table. CI runs it in the `budgets`
job and fails when a size is over budget; times and memory are only recorded.

| Metric | Linux, 2026-12-26 | Budget | |
|---|---|---|---|
| Release binary | 8.0 MB | 30 MB (the installer's) | ok |
| Installer (deb) | 3.6 MB | 30 MB | ok |
| Initial JavaScript, gzipped | 46.5 KB | 300 KB | ok |
| Lazy JavaScript, gzipped | none yet (lab screens: about 312 KB) | – | |
| First paint, cold | 545–660 ms | 1,000 ms | ok |
| First paint, warm | 309–365 ms | 400 ms | ok |
| Memory after 10 s idle, empty window | **285–319 MB** | 250 MB | **over** |

Times are medians of five starts, in three runs. They come from a lab build: the same app, plus
an observer that reports the first paint.

- **Cold is not a start after boot.** The script drops the app's files from the disk cache, but
  parts that other programs use stay. Each cold start read 70–142 MB from disk. The very first
  start of a new build took **1,104 ms** once, which is over the budget.
- **Most of the memory is WebKitGTK, not our code.** The window is almost empty, so real screens
  will add to it.
- This table counts 1 MB as 1,000,000 bytes. Memory in the sections above is in MiB, which gives
  numbers about 5% lower: 306 there is 321 here. The engine's 185–217 is 194–228 here, so app
  and engine together need about 480–550 MB, against 450.
- **Without a graphics card it is slower.** One run on an X11 display with software rendering, as
  on a CI runner: cold 623 ms, warm 429 ms (over), memory 379 MB (over).
- The script is for Linux only. The CI job itself has **not run** yet: GitHub refuses to start
  jobs because of a billing problem.
