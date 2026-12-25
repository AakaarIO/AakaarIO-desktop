# Phase 0 — task cards

**Links:** ← [Roadmap](../ROADMAP.md) · [Architecture](../ARCHITECTURE.md)

Eight cards, all in the desktop repo, `AakaarIO/AakaarIO-desktop`. Paths are from its root.
P0-1 and P0-2 first, in that order. P0-3 to P0-6 and P0-8 can then run in any
order or in parallel. P0-7 last.

The prompt to start the worker is [WORKER_PROMPT.md](../WORKER_PROMPT.md).

## Rules for every card

- **Branch:** `p0-<n>-<slug>` from `main`, or the shared `phase-0` branch the worker prompt
  names. Open a pull request; do not push to `main`.
- **Commits:** plain messages, no `Co-Authored-By` lines.
- **Scope:** touch only the paths the card lists. The website repo, cloned at `../AakaarIO`,
  is a read-only reference in Phase 0: never edit, commit or push there.
- **Versions:** resolve the current stable release at install time (`npm view <pkg> version`,
  `cargo search <crate>`), pin it exactly, commit lockfiles. Do not trust the PDF pins or
  memory. Rust: the installed stable, fixed in `rust-toolchain.toml`.
- **No GPL code.** Zed is for reading, not copying.
- **No secrets** in files, commits or reports.
- **Lab code:** spikes are dev-only screens under `src/lab/` and small modules in the
  core. Keep them minimal; Phases 1–2 replace them.
- **Report:** what changed (files) · commands run and their result · numbers measured ·
  what was *not* verified · questions for the planner.

---

## P0-1 — Repo basics and CI

**Why:** the repo is new. It needs house rules a worker reads first, and a CI that every
later card can rely on. Nothing here touches the website or its deploy.

**Before you start:** the owner has created the repo and the plan is already in `docs/`. If
either is missing, stop and say so.

**Touch:** `README.md`, `AGENTS.md`, `.gitignore`, `.editorconfig`, `.github/workflows/ci.yml`.

**Do:**
1. `README.md`: what the app is in five lines, and links to `docs/ARCHITECTURE.md`,
   `docs/ROADMAP.md` and the current task cards. Build commands are added by P0-2.
2. `AGENTS.md`: the standing rules from "Rules for every card" above, plus: every child
   process goes through `Sandbox::spawn`; agent and generated code run only in throwaway
   folders; the website repo is read-only except in Track C cards. Short; link to the
   architecture, do not repeat it.
3. `.gitignore` for Rust, Node, Tauri and editor files.
4. `ci.yml`, on pull requests and on pushes to `main`: job `core` (format check, Clippy with
   warnings as errors, tests) and job `ui` (`npm ci`, typecheck, tests, build), on Linux, with
   dependency caching. Until P0-2 lands, each job passes when its manifest is missing.
5. Do not add a licence file. The licence is the owner's decision (Architecture O2).

**Accept:**
- `actionlint` (or a dry read of the workflow) shows no errors.
- Both jobs run and pass on the pull request.

---

## P0-2 — Scaffold the workspace

**Read:** Architecture sections 4, 14, 17.

**Touch:** `Cargo.toml`, `rust-toolchain.toml`, `crates/**`, `src-tauri/**`, `src/**`,
`scripts/**`, `package.json` and UI config files, `README.md`, `.gitignore`.

**Do:**
1. Cargo workspace at the repo root with crates `protocol`, `core`, `cli` (`harness`, `brain`
   and `cloud` come when their phase starts). `rust-toolchain.toml`, shared lints, `mold` + `sccache`
   settings that are no-ops where those tools are missing.
2. `protocol`: one command, `app_info() -> { version, os, arch, data_dir }`, and one event
   stream, `tick` (a counter every second), as the pattern for everything later.
3. `core`: implements them. Creates the app-data folder and `app.db` with a `user_version`
   migration runner (`rusqlite`, bundled) and a `projects` table.
4. `cli`: `aakaar --version`, `aakaar doctor` (prints `app_info` and checks the database).
5. `src-tauri`: Tauri 2 shell that links `core` in-process and exposes the command and the
   stream. Capabilities grant commands to the app's own origin only. Strict CSP.
6. `src`: Vite + React + TypeScript + Tailwind 4 + Zustand. One screen showing `app_info`
   and the live tick. Dark dev-tool tokens copied from
   `../AakaarIO/design-kit/08-THEME-DARK-DEVTOOL.md` into this repo's styles.
7. TypeScript bindings generated from `protocol` by a script (`npm run bindings`) and checked
   in CI for drift. The UI uses a `CoreClient` interface; this card implements the Tauri
   transport only.
8. `README.md`: add prerequisites and the five commands a developer needs.

**Accept:**
- `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` pass.
- `npm ci && npm run typecheck && npm run build` pass.
- `npm run tauri dev` opens a window on this machine showing the version and a moving tick.
- `aakaar doctor` exits 0.
- The P0-1 jobs go green on the PR.

---

## P0-3 — Run the UI in a browser against the real core

**Read:** Architecture section 4 (the `CoreClient` paragraph), section 18.

**Touch:** `crates/cli`, `crates/core`, `src/core/`.

**Do:**
1. `aakaar serve --port <p>`: the same commands and streams over a WebSocket on `127.0.0.1`,
   with a random token printed at start and required on connect. Development builds only.
2. A WebSocket transport for `CoreClient`, chosen when the page is not inside Tauri.
3. One Playwright test: start `aakaar serve`, open the Vite page, assert the version and
   three ticks.

**Accept:** the Playwright test passes headless; the Tauri window still works; `serve` is
absent from release builds.

---

## P0-4 — Spike: preview in an iframe through the proxy

**Question:** does a proxied dev server with hot reload work inside a sandboxed iframe in
the app's webview, isolated from the app? (Architecture D8, sections 9 and 13.)

**Touch:** `crates/core` (a minimal proxy module), `src/lab/preview/`, `docs/SPIKES.md`.

**Do:**
1. Minimal reverse proxy on a random `127.0.0.1` port to a given upstream port: HTTP and
   WebSocket upgrade, plus injection of a ten-line bridge script into HTML that posts
   `window.onerror` to the parent.
2. Lab screen: an iframe (`sandbox="allow-scripts allow-forms allow-same-origin"` on the
   proxy origin) pointed at a throwaway Vite React app started by hand.
3. Check and record: page loads; editing a component hot-reloads; a thrown error reaches the
   app as an event; from inside the iframe, `window.__TAURI__` and `window.parent` access are
   unavailable; no mixed-content block.

**Accept:** `SPIKES.md` has a "Preview" section with a yes/no per check on Linux WebKitGTK,
the measured hot-reload delay, and, for anything that failed, what the fallback would cost
(child webview, or a separate preview window). CI artefacts for macOS and Windows are a
bonus, not required.

---

## P0-5 — Spike: CodeMirror 6 and one language server

**Question:** is CodeMirror 6 fast enough on WebKitGTK, and does a language server work
through the core? (Architecture D4, sections 5 and 15.)

**Touch:** `src/lab/editor/`, `crates/core` (a minimal LSP relay), `docs/SPIKES.md`.

**Do:**
1. Lab screen with CodeMirror 6: TypeScript highlighting, a merge view showing a sample
   change with accept and reject per chunk.
2. Load a 50,000-line file and a 5 MB file; measure load time and worst frame time while
   typing and scrolling.
3. Core relay that starts `typescript-language-server` (installed in a temp folder for the
   spike) and forwards messages over a channel; connect the first-party CodeMirror LSP
   client; show a diagnostic and a hover.
4. Record the lazy-loaded editor bundle size (gzipped).

**Accept:** `SPIKES.md` "Editor" section with the numbers against the section 15 budgets and
a clear verdict: keep CodeMirror 6, or the specific reason not to. If the first-party LSP
client is missing or unfit, say so and name the alternative you tested.

---

## P0-6 — Spike: terminal and stream throughput

**Question:** can channels carry terminal output and agent events without freezing the UI?
(Architecture section 4, last bullet.)

**Touch:** `crates/core` (minimal PTY module), `src/lab/terminal/`, `docs/SPIKES.md`.

**Do:**
1. Spawn the user's shell with `portable-pty` through a `Sandbox::spawn` stub (pass-through
   for now; the call site is the point). Bytes go over a channel in ~16 ms frames.
2. Lab screen with xterm.js (WebGL renderer where available), resize wired through.
3. Measure: `cat` of a 100 MB file (time, peak app memory, UI responsiveness), and 10,000
   small JSON events per second through the event stream.
4. Closing the screen kills the shell and its children.

**Accept:** `SPIKES.md` "Streams" section with the numbers, whether input stayed responsive,
and the frame size that worked best.

---

## P0-8 — Spike: the agent engine (`dsh`) behind ACP

**Question:** can DeepSeek Harness be our engine, driven over ACP, using host tools over MCP,
pointed at endpoints we control, without sending anything elsewhere? ([AI layer](../AI-LAYER.md)
sections 2 and 11.)

**Touch:** `spikes/engine/` (throwaway; not part of the workspace build), `docs/SPIKES.md`. No changes to the crates from other cards.

**Do:**
1. In a temp folder, install an exact version of `@deepseek-ai/dsh` with a lockfile. Record
   version, licence file, Node version needed, size on disk. Run it with a Node binary you
   download into the spike folder, not the system Node, and with its own home folder.
2. Write a small Rust ACP client (use the official `agent-client-protocol` crate if it fits)
   that starts `dsh` in ACP mode, opens a session on a throwaway project, sends a prompt,
   prints every update, and answers permission requests (approve one, deny one).
3. Write a minimal MCP server in Rust exposing one host tool (`preview_status`, returning
   fixed JSON). Give it to the session and get the model to call it.
4. Write a small logging reverse proxy. Point the engine's Anthropic and OpenAI-compatible
   providers at it. Confirm requests arrive with the token you set and can be forwarded.
5. Run the engine with networking observed (the proxy plus a firewall rule or
   `strace`/`ss` capture). List every host it contacts by default. Apply the documented
   settings to disable session upload and telemetry; list again.
6. With a real key if the owner provided one: run a three-turn session and record the
   vendor's usage numbers per turn (input, cache write, cache read). If cache reads are zero
   on turn two, diff the request bodies and name what changed in the prefix.
7. Find out how file writes happen (through ACP client file methods, or its own filesystem
   layer), and how skills are discovered (can a per-session folder be supplied?).
8. Measure start time to first ACP response, memory idle and during a turn.

**Accept:** `SPIKES.md` "Engine" section answering the nine questions in AI layer section 11,
each with evidence (command and output excerpt), plus a verdict: adopt, adopt with listed
conditions, or do not adopt and why. Anything needing a key that was not available is
reported "not run", never guessed.

**Do not:** copy prompt text from reverse-engineered Antigravity material; commit keys; leave
the engine able to write outside the throwaway project.

---

## P0-7 — Baselines and budget checks

**Read:** Architecture section 15.

**Touch:** `scripts/`, `.github/workflows/ci.yml`, `docs/SPIKES.md`.

**Do:**
1. Script that reports: release binary size, installer size (AppImage or deb), initial and
   lazy JS sizes gzipped, cold and warm time to first paint, idle memory after ten seconds.
2. Fail CI when the initial JS or the binary exceeds its budget. Time and memory are
   recorded, not enforced, until we have stable runners.
3. Add a "Baselines" table to `SPIKES.md`.

**Accept:** the script runs locally and in CI; the table is filled in for Linux.
