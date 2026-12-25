# Phase 1 — task cards: workspace and Code mode

**Links:** ← [Roadmap](../ROADMAP.md) · [Architecture](../ARCHITECTURE.md) · [Spike notes](../SPIKES.md) · [Worker prompt](../WORKER_PROMPT.md)

**Outcome:** open a folder, edit, search, use a terminal and Git, close the app, reopen it and
find everything where it was. A usable, light editor with no AI in it yet.

Ten cards. P1-1 and P1-2 first, in that order: they clean up Phase 0 and fix the protocol
that every later card builds on. Then P1-3, P1-5, P1-6, P1-4, P1-7, P1-8, P1-9. P1-10 last.

**Not in Phase 1:** language servers, the preview, dependency installs, the agent, sign-in,
push and pull, a second window, Build and Design modes. The Phase 0 lab code for those stays
behind the `lab` feature until its phase replaces it.

## Rules for every card

The rules in [AGENTS.md](../../AGENTS.md) apply. In addition:

- **Branch:** `phase-1`, cut from `main`. One commit (or a short series) per card, each
  message starting with the card id.
- **The UI reaches the core only through `CoreClient`.** No Tauri import outside
  `src/core/`. Every new command and stream is added in `crates/protocol` and the bindings
  are regenerated.
- **Everything has an id.** No command acts on "the most recent" terminal, project or file.
- **Tests never touch the person's own files.** `HOME` and `AAKAAR_DATA_DIR` point at temp
  folders; tests start `/bin/sh`, never the person's shell. (A Phase 0 test left an empty
  `~/.zsh_history` behind.)
- **New dependencies** are listed in the report with licence and size cost. MIT, Apache-2.0,
  BSD, ISC and MPL-2.0 are fine; anything else, stop and ask. Nothing over 15 KB gzipped
  joins the start-up JavaScript without a line in the report saying why.
- **Numbers** are measured in a release build, with the method stated.
- **CI:** GitHub cannot start jobs on this repo until the owner fixes billing. Until then,
  run the commands the CI jobs run, locally, and say "not run in CI" in the report.
- **Budgets** are in Architecture section 15. A card that would break one stops and reports.

---

## P1-1 — Clean up Phase 0 and make CI complete

**Why:** lab commands ship in release builds today, the core and the window disagree on the
app's identity, and the only test that joins the real UI to the real core does not run in CI.

**Touch:** `crates/**`, `src-tauri/**`, `src/main.tsx`, `src/lab/**`, `scripts/**`,
`.github/workflows/ci.yml`, `package.json`, `README.md`.

**Do:**
1. Put every lab command, stream and screen behind a `lab` Cargo feature and a matching
   build flag in the UI. Off by default. `scripts/baseline.py` builds with it on.
2. One app identity. A single constant, `com.aakaario.desktop` unless the owner has named
   another, decides the window identifier and the core's data folder. Remove the second name.
3. CI: add a job that runs the browser test (`npm run e2e`), installing the browser it
   needs. Locally the test still honours `CHROMIUM_PATH`.
4. `README.md`: how to run the lab build and the browser test.

**Accept:**
- A release build refuses every lab command (a test sends each one), and its JavaScript
  contains no lab screen.
- `aakaar doctor` and the window report the same data folder.
- The CI file passes `actionlint`; the new job's commands pass locally.

---

## P1-2 — Protocol v1

**Read:** Architecture section 4, "Protocol rules"; Spike notes, Streams point 7 and Editor
point 4.

**Touch:** `crates/protocol`, `crates/core`, `crates/cli`, `src-tauri/src`, `src/core/`.

**Do:**
1. `subscribe` returns a promise that resolves when the stream is live and rejects with the
   reason when it cannot start. Remove the lab's retry of the first message.
2. Ordered writes. Data sent to one resource without waiting arrives in the order it was
   sent, on both transports. The guarantee belongs to the protocol and the client, not to
   each caller. Two ways are known: a queue per resource in the client (measured at 0.2 ms
   per message) or sequence numbers put back in order by the core. Choose one and say why.
3. Errors are `{ code, message }`, with codes the UI can branch on, instead of a string.
4. `app_info` carries a protocol version; the WebSocket transport refuses a client built for
   another version with a clear message.

**Accept:**
- A test sends 2,000 writes without waiting and reads them back in order: against the core
  directly, over the WebSocket, and in the window (the lab terminal's `order=1` run, three
  times, zero out of place).
- A subscription to a stream that cannot start rejects; the UI shows the message.
- Bindings are regenerated and the drift check passes.

---

## P1-3 — Workspace: projects, files, watching

**Read:** Architecture sections 5, 13 and 14.

**Touch:** `crates/protocol`, `crates/core`.

**Do:**
1. **Projects.** Open a folder as a project: an id, a name, the canonical root. Recent
   projects, most recent first. A missing folder is reported, not dropped silently.
2. **Saved state.** A small per-project store for what the UI needs after a restart (open
   tabs, active tab, cursor and scroll per tab, panel sizes). The core stores it as opaque
   JSON under a key; it does not know the shape.
3. **Listing.** One folder level at a time, folders first. Entries that Git ignores are
   marked, not hidden; `.git` is hidden.
4. **Read and write.** Text files only: a binary file or one over 20 MB returns a clear error
   instead of content. A read returns a version stamp; a write names the stamp it started
   from and fails with a conflict if the file changed on disk meanwhile. Writes are atomic
   (temp file, then rename) and keep the file's permissions.
5. **Create, rename, delete.** Delete moves to the system trash.
6. **Path checks.** Every path is made canonical and must be inside the project root. A
   symlink that leads outside is refused, for reading and for writing.
7. **Watching.** A stream of changed paths, debounced to about 100 ms. Ignored folders such
   as `node_modules` are not watched.

**Accept:**
- Tests in temp folders cover each point, including: a symlink out of the project, `..` in a
  path, a write over a file that changed on disk, a delete that lands in the trash, a
  rename seen by the watcher.
- Listing a folder with 5,000 entries returns in under 50 ms.
- Opening the 50,000-file fixture (P1-10 writes its generator; write it here if you need it
  first) uses no more than 150 MB extra in the core.

---

## P1-5 — The window: layout, palette, keys

**Read:** Architecture section 16; `../AakaarIO/design-kit/08-THEME-DARK-DEVTOOL.md`;
`../AakaarIO/UI-Server/app/code/_components` for ideas you may copy.

**Touch:** `src/**` (not `src/lab`), `src-tauri/**` for the folder dialog only.

**Do:**
1. The layout from section 16, Code mode only: a left panel (Files, Search, Git), the
   editor area, a terminal dock, a status bar. Panels resize, collapse and remember their
   size. No mode switcher yet: it appears when a second mode exists.
2. A welcome screen: open a folder, recent projects.
3. **One action registry.** Every action has an id, a title and an optional key. The command
   palette lists them all; menus and buttons call the same actions. Keys can be shown
   beside each action. No action exists only as a button.
4. The file tree: lazy, virtualised, keyboard-navigable, with create, rename and delete, and
   ignored entries dimmed. It updates from the watcher.
5. The folder picker is the only native dialog. In the browser transport a path field
   replaces it, so tests can run.

**Accept:**
- Browser tests against `aakaar serve` on a fixture project: open it, expand folders,
  create and rename a file, run three actions from the palette by typing.
- Every action in the registry is reachable from the palette (a test walks the registry).
- The whole window can be driven without a mouse.
- Start-up JavaScript stays under 300 KB gzipped; the tree scrolls a 10,000-entry folder
  without a frame over 32 ms.

---

## P1-6 — The editor

**Read:** Spike notes, "Editor"; Architecture section 15.

**Touch:** `src/editor/**` (new), `src/**` as needed. Move what is worth keeping from
`src/lab/editor/` and delete the rest of that folder except the language-server lab.

**Do:**
1. Tabs over CodeMirror 6, each editor in a shadow root as the spike found necessary. The
   editor chunk loads on demand.
2. Highlighting for TypeScript, JavaScript, JSX and TSX, HTML, CSS, JSON, Markdown and
   Python. Each language loads when a file needs it.
3. Saving: automatically one second after the last key and when the tab loses focus, and at
   once on the save key. A file changed on disk reloads if the tab is clean and shows a
   choice (keep mine, take theirs, compare) if it is not.
4. Find and replace in the file, go to line, and a compare view built on the merge view.
5. After a restart the same tabs open, with cursor and scroll where they were (P1-3's store).
6. **Typing cost.** The spike measured 21–23 ms per key, caused by highlighting. Record a
   profile of one key press and find where the time goes. Try, and report each result: the
   highlighter limited to what is on screen, a lighter highlight style, and parsing off the
   main thread. Keep the idle-callback fix from the spike.

**Accept:**
- Browser tests: open, edit, auto-save, change the file on disk under a clean tab and under
  a dirty one, restart and find the tabs back.
- Typing in the 50,000-line file meets the interim budget (median ≤ 25 ms, worst ≤ 60 ms),
  measured the way the spike measured it. The report says how close the 16 ms target is and
  what it would take.
- The editor chunk stays under 250 KB gzipped.

---

## P1-4 — Search: file finder and full text

**Read:** Architecture sections 5 and 15.

**Touch:** `crates/protocol`, `crates/core`, `src/**` for the two panels.

**Do:**
1. **File finder.** An in-memory list of the project's files, built when the project opens
   with the `ignore` crate and kept current from the watcher. Fuzzy matching with `nucleo`.
   A palette-style picker in the UI.
2. **Full text.** A stream of matches from the `grep` crates: plain or regular expression,
   case and whole-word options, include and exclude patterns. Results arrive in batches. A
   new query, or closing the panel, cancels the old one. The list is capped, and says so.
3. Results open the file at the line.

**Accept:**
- On the 50,000-file fixture: the list builds in under 1 s; the finder's first results come
  in under 50 ms; text search's first results come in under 100 ms.
- A test proves a cancelled search stops reading files.
- Typing in the editor stays within its budget while a search runs.

---

## P1-7 — The terminal

**Read:** Spike notes, "Streams".

**Touch:** `crates/core`, `crates/protocol`, `src/terminal/**` (new). Replace the lab terminal.

**Do:**
1. Terminals by id, several at once, each starting in the project root with the person's
   shell (`$SHELL`, falling back to `/bin/sh`), through `Sandbox::spawn` with the user-shell
   profile.
2. Keep what the spike proved: 4 ms frames, the first output after a pause sent at once,
   acknowledgements with a 1 MB limit, the WebGL renderer, input through the ordered write
   from P1-2.
3. Resize, copy and paste, clear, and a clickable file path that opens the file.
4. Closing a terminal, closing the project and quitting the app each end the shell and
   everything in its session. The known gap stays documented: a child that starts its own
   session escapes until the Phase 3 sandbox.

**Accept:**
- Tests with `/bin/sh` and a temp `HOME`: output, resize, two terminals at once, a
  background job killed on close, input order.
- `cat` of the 100 MB file still finishes in under 2.5 s at 55 fps or better, with the app's
  memory within 100 MB of the spike's peak.
- No shell is left running after the app quits (checked by a test that lists processes).

---

## P1-8 — Git

**Read:** Architecture D6 and section 5.

**Touch:** `crates/core`, `crates/protocol`, `src/git/**` (new).

**Do:**
1. `git2` with its bundled libgit2 and without the network features, so nothing links
   OpenSSL yet. Push and pull come in a later phase.
2. Status as a stream that refreshes after file changes, without blocking anything.
3. The Git panel: changed files grouped as staged and not staged; stage and unstage a file;
   commit with a message; discard a file's changes after a confirmation; start a repository
   in a project that has none. The branch name shows in the status bar.
4. A changed file opens in the compare view against the last commit.
5. The author comes from the person's Git settings. If there is none, ask once and keep the
   answer in the app's settings, not in their Git settings.

**Accept:**
- Tests on temp repositories for each action, run with a `PATH` that has no `git` in it.
- Status on the 50,000-file fixture returns in under 1 s and typing stays within budget
  while it runs.
- A commit made in the app is read back correctly by the real `git` (a test that uses `git`
  only to check, and is skipped where `git` is missing).

---

## P1-9 — Memory: where it goes

**Why:** an empty window measured 285–319 MB, most of it WebKitGTK. The budget was raised to
match. This card finds out what, if anything, can be had back cheaply. Half a day, no more.

**Touch:** `src-tauri/**`, `scripts/**`, `docs/BASELINES.md`.

**Do:**
1. Break the measured memory down by process (the app, WebKit's web and network processes)
   and say what each holds.
2. Try the settings that cost nothing visible: WebKit's cache model and any features we do
   not use, the fonts we ship, anything loaded at start that could wait. Measure each alone.
3. Keep only changes that save more than 10 MB and change nothing the user can see.

**Accept:** a table in `docs/BASELINES.md` with each attempt and its saving, and a
recommendation for the budgets in Architecture section 15. "Nothing worth keeping" is a
valid result.

---

## P1-10 — Baselines and the Phase 1 check

**Touch:** `scripts/**`, `.github/workflows/ci.yml`, `docs/BASELINES.md`.

**Do:**
1. A generator for the 50,000-file fixture, written to a temp folder, never committed.
2. Extend `scripts/baseline.py`: memory with a project open (editor and terminal), typing
   cost, finder and search times, status time. Sizes still fail CI when over budget; times
   and memory are recorded.
3. `docs/BASELINES.md`: the table for Phase 1 beside the Phase 0 numbers.
4. Walk the Phase 1 exit criteria in the roadmap, one by one, in a release build, and
   record each as shown, not shown, or not run.

**Accept:** the script runs locally from a clean checkout; the table is filled in for Linux;
the exit-criteria list is in the final report with evidence for each line.
