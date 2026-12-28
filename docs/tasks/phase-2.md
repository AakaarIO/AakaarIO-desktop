# Phase 2 — task cards: runtime and preview

**Links:** ← [Roadmap](../ROADMAP.md) · [Architecture](../ARCHITECTURE.md) · [Spike notes](../SPIKES.md) · [Baselines](../BASELINES.md) · [Worker prompt](../WORKER_PROMPT.md) · done: [Phase 1 cards](phase-1.md)

**Outcome:** on a computer with no Node installed, choose "New project", pick a starter, and
see it running in a live preview inside the app. Edit a file and the preview updates. An
error in the page shows up in the app with its file and line. Clicking an element opens its
source. Still no AI.

Eleven cards, in this order: P2-1 to P2-4 first (follow-ups, start time, three systems in
CI, the isolation decision), then P2-5 to P2-10 (the feature), P2-11 last.

**Not in Phase 2:** the agent and the engine, the sandbox (Phase 3; in this phase only our
own starter code and the person's own projects run), sign-in and the catalog, Python and
`uv`, a full-stack starter, Build and Design modes, deploying, language servers.

## Rules for every card

The rules in [AGENTS.md](../../AGENTS.md) apply. In addition:

- **Branch:** `phase-2`, cut from `main`. One commit (or a short series) per card, each
  message starting with the card id.
- **CI runs now.** A card is done when CI is green on its last commit, as well as its
  "Accept" lines shown locally. Say which run.
- **The UI reaches the core only through `CoreClient`.** Every new command and stream goes
  in `crates/protocol`; bindings are regenerated. Everything has an id.
- **Every child process starts through `Sandbox::spawn`,** with a profile that says what it
  is: `DevServer`, `Install`, `Toolchain`. They pass through today. Phase 3 restricts them
  without touching the callers.
- **Nothing in this phase runs before the first paint.** The supervisor, the toolchain
  check, the proxy and their JavaScript start on first use. P2-2 sets the measurement; every
  card that touches start-up measures the warm start before and after.
- **Tests never touch the person's files and never use the network,** except tests marked
  as network tests, which run in one CI job and on request. `HOME`, `AAKAAR_DATA_DIR` and
  every project a test creates are in temp folders. Downloads in tests come from a local
  server.
- **Trust is stored in `app.db`, never in the project folder.** A file inside a project can
  never make the app run something without the person's action.
- **New dependencies** are listed in the report with licence and size. MIT, Apache-2.0, BSD,
  ISC and MPL-2.0 are fine. Unicode-3.0, Zlib, BlueOak-1.0.0 and OFL-1.1 (fonts) are in use
  and wait for the owner's decision (O13); do not add more of them. Anything else, including
  C code compiled into a dependency, stop and ask.
- **Numbers** are measured in a release build, with the method stated. Budgets are in
  Architecture section 15. A card that would break one stops and reports.
- **Three systems.** After P2-3, code that differs by system sits behind one small function
  per difference, and compiles on all three. Say in each report what ran on which system.
  "Compiled and tested in CI" is not "run on a real machine".

---

## P2-1 — Phase 1 follow-ups

**Why:** the Phase 1 review found five small gaps. They are cheap now and the agent of
Phase 3 will lean on all of them.

**Touch:** `crates/**`, `src/git/**`, `src/window/**`, `scripts/**`,
`.github/workflows/ci.yml`, `docs/BASELINES.md`.

**Do:**
1. **Project roots.** `OpenProject` refuses the root of the file system, the person's home
   folder itself, and the app's own data folder, with a clear message. Folders inside the
   home folder are fine.
2. **`.git` is not a file.** The file commands (read, write, create, rename, delete, list)
   refuse `.git` and everything inside it. Git commands are the only way in.
3. **Read-only files.** Writing one returns its own error code, not `Internal`, and the
   editor says the file is read-only.
4. **Hooks and signing.** When the repository has an active commit hook, or asks for signed
   commits, the commit box says that the app runs neither and that the terminal does. The
   person can still commit after acknowledging it once per project. Never silent.
5. **Licence check in CI.** A job that fails when a Rust or npm dependency has a licence
   outside the list in "Rules for every card". Record in the report what such a tool cannot
   see (C code inside a crate, as with `xdiff`).
6. **Typing budget.** The check in `scripts/baseline.py` uses the new budget: median 16 ms,
   worst 60 ms.

**Accept:** a test for each of 1 to 4; the licence job is green and fails on a test
dependency with a refused licence; `baseline.py` reports typing against 16 and 60 ms.

**Not in this card:** Git status for a folder inside a larger repository. It stays as it is,
with its message, until Phase 8.

---

## P2-2 — Start time: where it goes

**Why:** the warm start went from 309–365 ms to 361–393 ms of a 400 ms budget, and four of
twenty single starts were over. Every phase adds to it unless someone owns it. Half a day.

**Touch:** `src/**`, `src-tauri/**`, `scripts/**`, `docs/BASELINES.md`.

**Do:**
1. Break the warm start into its parts: process start, the core opening its database, the
   window, the first script, the first paint. Say what Phase 1 added.
2. Try what is cheap: what loads before the first paint and could wait, work done at
   start that could be done later, fonts. Measure each alone. Keep what saves more than
   10 ms and changes nothing the person sees.
3. Make `baseline.py` report the median and the slowest of twenty warm starts, and make it
   fail when the median is over 400 ms on the machine it runs on. CI records the number and
   does not fail on it: its runners are too uneven.

**Accept:** a table in `docs/BASELINES.md` with the parts and each attempt; the new warm
median; a recommendation for the budget. "Nothing worth keeping" is a valid result.

---

## P2-3 — Mac and Windows in CI

**Why:** Mac and Windows have never been compiled. Issue #4 lists what differs. The repo is
public, so GitHub's standard runners for all three systems cost nothing.

**Touch:** `.github/workflows/**`, `crates/**`, `src-tauri/**`, `scripts/**`, `README.md`.

**Do:**
1. CI jobs on macOS and Windows that build the workspace, run the Rust tests and the UI
   tests, and build the app. Fix what does not compile.
2. Each difference in issue #4 gets one small function with a version per system:
   - ending a process and everything it started (process group on macOS, job object on
     Windows);
   - the shell (PowerShell on Windows when it is there);
   - paths (no `\\?\` form reaches the UI or a child process);
   - closing on a signal, or its Windows equivalent at log-off.
3. The terminal and trash tests run on every system where they can. Where one cannot, it is
   skipped with the reason in its name.
4. Installer formats in `tauri.conf.json`: `.dmg` for Apple and Intel chips with an ad-hoc
   signature, an `.exe` installer for 64-bit Windows, `.deb` and `.AppImage` on Linux. CI
   keeps them as build artefacts. The size check covers `.deb`, `.dmg` and `.exe` (30 MB);
   the `.AppImage` is recorded only (Architecture section 15).
5. Try to start the built app on the macOS and Windows runners and have it report its first
   paint. If a runner cannot show a window, say so; do not spend more than two hours on it.
6. Tick off in issue #4 what is done.

**Accept:** CI green on three systems; the artefacts exist; the report has a table of what
compiled, what was tested and what actually ran, per system.

**Stop and report if:** a difference needs a design decision, for example what happens to a
running dev server at Windows log-off.

---

## P2-4 — Preview isolation: the decision

**Read:** Spike notes, "Preview (P0-4)", points 1 and 2; Architecture section 13, first row.

**Why:** in Phase 0, a page in the preview frame could reach Tauri's command entry points on
Linux, and only a random key per launch stopped a forged command. Phase 2 puts customer code
in that frame every day. This card decides where the preview lives before P2-8 builds it.

**Touch:** `crates/core/src/lab/**`, `src/lab/**`, `src-tauri/**`, `docs/SPIKES.md`.

**Do:**
1. In the lab build, give the frame the real key on purpose and send well-formed commands
   through both entry points: `call`, `subscribe`, and one that would open a project.
   Record whether Tauri refuses them, and why (origin, capability, something else).
2. Repeat on macOS and Windows on the CI runners if P2-3 got a window there. Otherwise "not
   run", and say what the person with a Mac or a Windows computer must do: one command.
3. Decide by this rule:
   - refused with the key known, on every system that ran: the preview stays a sandboxed
     frame;
   - not refused anywhere, or not run on a system: the preview is its own webview with no
     commands, on every system. One way to build the preview is better than two.
4. If it is its own webview: show that it can be placed over the panel, resized with it,
   hidden behind the palette and dialogs, and that the bridge still reports to the app.
   Measure its memory and the hot-reload delay against the Phase 0 numbers (26–48 ms).
5. Keep the forged-command probes as a test that runs in CI.

**Accept:** the answer with its evidence in `docs/SPIKES.md`; the probes in CI; if the
webview route is taken, a lab screen that shows it working on Linux.

**Stop and report if:** the webview route costs more than two days, or needs an unstable
Tauri feature. The planner decides then.

---

## P2-5 — Supervisor

**Read:** Architecture section 9, "Supervisor".

**Touch:** `crates/protocol`, `crates/core`, `src/core/`, `src/tasks/**` (new).

**Do:**
1. One place in the core that runs a project's long-lived processes ("tasks"): a dev
   server, an install. Each has an id, a kind, a state (starting, running, stopped, failed)
   and belongs to a project.
2. Each task starts through `Sandbox::spawn` with its profile, in its own process group
   (job object on Windows). Stopping it ends everything it started. Closing the project or
   quitting the app stops every task; nothing is left running.
3. **Ports.** The core chooses a free port on `127.0.0.1` and gives it to the task. It keeps
   the same port for a project from one run to the next when it is free, so the page's
   saved data survives. A task that binds another address or port is reported, not followed.
4. **Health.** A dev server is "running" when it answers on its port. A task that ends by
   itself is "failed", with its last lines and exit code.
5. **Logs.** Output goes into a ring buffer (the last 2,000 lines or 1 MB) and streams to the
   UI with the flow control the terminal uses.
6. Restart is stop, then start, in order. Two starts of the same task are one task.
7. UI: a small task strip in the status bar (state and name) and a log view in the dock.

**Accept:**
- Tests with a small program of our own as the server: start, healthy, stop, restart, crash,
  port taken by another program, a child that outlives its parent is ended.
- After quitting the app with two tasks running, none of their processes is left.
- 2,000 log lines a second do not make typing miss its budget.

---

## P2-6 — Toolchains and installing dependencies

**Read:** Architecture section 9, "Toolchains"; section 13, last row.

**Touch:** `crates/core`, `crates/protocol`, `src/tasks/**`, `scripts/**`, `toolchains.toml`
(new).

**Do:**
1. `toolchains.toml` pins Node and pnpm: version, download address and SHA-256 for each
   system and chip we build for. One Node for dev servers now and for the engine in
   Phase 3: check the Spike notes for what the engine ran on.
2. Download into the app's data folder on first need, with progress as a stream. Verify the
   checksum before unpacking. Unpack safely: no entry may land outside the target folder,
   through its name or through a link. A failed or stopped download leaves nothing half
   done and can be tried again.
3. Tasks get the managed tools first in their `PATH`. Project terminals get them last, so a
   person's own Node wins there and a person without Node still has one.
4. Installing: with the project's lockfile, exactly (`--frozen-lockfile` or its
   equivalent), as an `Install` task. Dependency scripts do not run unless the starter
   lists the package. The package store is shared between projects in the app's data
   folder.
5. Switch off update checks and usage reporting in the tools we run.
6. For a project we did not create: detect npm, pnpm or yarn from its lockfile. Use the
   managed pnpm or the npm that comes with Node; for yarn, use the person's own or say that
   it is missing.

**Accept:**
- With no `node` anywhere in `PATH` and an empty data folder: the download, the check and
  `node --version` work (network test).
- A wrong checksum, a cut connection and an archive with a path that leaves the folder are
  each refused (tests with a local server).
- Download size recorded against the 80 MB first-run budget.

---

## P2-7 — Starters and "New project"

**Read:** Architecture section 9, "Starters"; `../AakaarIO/design-kit/` for the look.

**Touch:** `starters/**` (new), `crates/core`, `crates/protocol`, `src/window/**`,
`src/project.ts`, `.github/workflows/ci.yml`.

**Do:**
1. Two starters, written by us, each a complete small project with a lockfile:
   - `site`: Vite, HTML, CSS and TypeScript;
   - `react-app`: Vite, React and TypeScript.
   Each looks finished on its first run, in the design kit's style, and has a manifest
   (`aakaar.json`) with its dev command, how it takes its port and its health path.
2. They are built into the app (text only, small). The catalog replaces this in Phase 4.
3. "New project" on the welcome screen and in the palette: name, starter, folder (default:
   an `AakaarIO` folder in the person's documents). The core copies the starter, makes a
   Git repository with a first commit, records the project as trusted, installs and starts
   it.
4. **Trust.** A project created here starts its dev server when opened. Any other folder
   shows a "Run" button and starts nothing until it is pressed; pressing it records trust
   for that folder in `app.db`.
5. Projects we did not create: a dev command is found for Vite and Next.js projects. For
   anything else the app says that preview is not set up for this project, and the terminal
   still works.
6. CI builds each starter from its lockfile: install, typecheck, build.

**Accept:**
- From the welcome screen to a running starter with no Node on the machine (network test).
- Opening a folder that contains an `aakaar.json` of someone else's starts nothing.
- A starter's production build contains nothing of ours (no bridge, no source stamps).
- Time from "Create" to the first preview, recorded with an empty and with a filled
  package store.

---

## P2-8 — Preview

**Read:** Spike notes, "Preview (P0-4)"; the answer of P2-4.

**Touch:** `crates/core`, `crates/protocol`, `src/preview/**` (new), `src/window/**`,
`src-tauri/**`; delete the lab's preview when this replaces it.

**Do:**
1. A proxy per project on `127.0.0.1`, on a port the core chooses. It forwards only to the
   dev server the supervisor started for that project. No command takes a port or an
   address from the UI.
2. It checks `Host` (Spike notes, point 4), passes WebSocket upgrades for hot reload, and
   adds the bridge script to HTML pages as a file from its own origin, not inline, so a
   page with its own content policy still loads it. When a page's policy blocks it, the app
   says the bridge is off for that page.
3. The preview sits in the container P2-4 chose, as a panel beside the editor in Code mode:
   reload, back and forward, a path field, three widths (desktop, tablet, phone), "open in
   browser".
4. States the person can read: installing, starting, running, failed (with the last log
   lines and a way to the log), stopped. No blank panel in any of them.
5. Messages from the page are untrusted text: checked for origin and shape, size-limited,
   never rendered as HTML.
6. The app's own error output goes nowhere the page can read (Spike notes, point 2).

**Accept:**
- Edit a component in a starter: the preview updates without losing the page's state.
  Delay recorded against Phase 0's 26–48 ms.
- A request to the proxy with another `Host`, and a request for a server the supervisor did
  not start, are refused (tests).
- The forged-command probes of P2-4 pass against the product preview.
- Browser tests for the states.

---

## P2-9 — Errors from the page

**Touch:** `crates/core`, `crates/protocol`, `src/preview/**`, `src/problems/**` (new),
`starters/**`.

**Do:**
1. The bridge reports uncaught errors, rejected promises, console errors, failed requests,
   and the dev server's own build errors.
2. Each error carries the file and line **in the source**, not in the code the dev server
   sends. Resolve it with the source maps; test with a `.tsx` file where the two differ.
3. A Problems panel lists them, newest first, repeated ones counted once. Selecting one
   opens the file at the line. The status bar shows the count.
4. Errors are kept per project in memory, bounded, and cleared on reload. The same data is
   what the agent's `preview` tool reads in Phase 3, so it is a command in the protocol, not
   UI state.

**Accept:** a starter page that throws, one that rejects, one that requests a missing file
and one with a syntax error each produce an entry with the right file and line (browser
tests). 1,000 errors a second do not freeze the window.

---

## P2-10 — Click an element, open its source

**Touch:** `starters/**`, `packages/source-stamp/**` (new, our Vite plugin),
`src/preview/**`, `crates/core`.

**Do:**
1. A small Vite plugin of our own, used by both starters in development only, stamps each
   element with its source file, line and column.
2. "Select" in the preview's toolbar, and a key: the page highlights the element under the
   pointer; a click opens its file at the line and switches select mode off. Escape leaves.
3. The highlight is drawn by the bridge inside the page. The app only receives the file and
   position, checks that the file is in the project, and opens it.
4. The event carries what Phase 3 and Phase 7 need: file, line, column, tag, and the
   element's text cut to 200 characters.

**Accept:** in both starters, clicking a heading opens the line that contains it (browser
test). A production build has no stamps (the test of P2-7). Select mode adds no cost when
off: the hot-reload delay is unchanged.

---

## P2-11 — Baselines and the Phase 2 check

**Touch:** `scripts/**`, `.github/workflows/ci.yml`, `docs/BASELINES.md`.

**Do:**
1. Extend `scripts/baseline.py`: download size of the toolchain; time from "Create" to the
   first preview (empty and filled store); hot-reload delay; memory of the app with a
   preview running, and separately the memory of the dev server and Node; warm start;
   processes left after quitting.
2. `docs/BASELINES.md`: the Phase 2 table beside Phase 1.
3. Walk the Phase 2 exit criteria in the roadmap in a release build with no Node in `PATH`
   and an empty home folder. Record each as shown, not shown or not run, per system.

**Accept:** the script runs from a clean checkout; the table is filled for Linux, and for
macOS and Windows as far as CI could run it; the exit-criteria list is in the final report
with evidence for each line.
