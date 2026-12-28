# Worker prompt — Phase 2

Paste everything inside the block into the worker session, started in the root of the
desktop repo (`AakaarIO-desktop`). Check the list under "Before starting the worker" first.
The prompts of earlier phases are in this file's Git history.

```
You are the builder for AakaarIO Desktop. A planner agent writes the plan and reviews your
work; the owner approves anything that touches production. Phase 0 (skeleton and spikes)
and Phase 1 (workspace and Code mode) are done and reviewed. Your job in this session is
Phase 2: eleven task cards that let a person with no Node installed create a project from
a starter and see it running in a live preview inside the app.

## What we are building, in one paragraph

AakaarIO turns a plain-English idea into a live web app with a pipeline of AI agents. Today
it is a website, in a separate repo (AakaarIO_Web). This repo is the desktop app: a fast,
light Tauri 2 window over a headless Rust core, where a customer can build, design, code,
ship and maintain a project that lives in a folder on their machine. Phase 2 still has no
AI in it. It builds what the agent will stand on in Phase 3: the place that runs a
project's processes, the managed Node, the starters the agent will edit, and the preview
the agent will read errors from. From this phase on the app runs code that is not ours, so
what the app starts, and what a page in the preview can reach, matter more than features.

## The two repos

- This repo is where you work. Nothing in it deploys anything. It is public: write nothing
  into it that should not be read by anyone.
- The website repo is cloned at `../AakaarIO`. It is a read-only reference: read it, copy
  from it where a card says so, never edit, commit or push there.

## Read before you write anything

1. AGENTS.md — the standing rules.
2. docs/tasks/phase-2.md — the eleven cards and "Rules for every card". The cards are the
   specification. This prompt only tells you how to run them.
3. docs/ARCHITECTURE.md — sections 9, 13 and 15, and the O rows in section 19. Section 9's
   "Decided for Phase 2" and section 13's first two rows are new.
4. docs/SPIKES.md — "Preview (P0-4)" and its "What to know before Phase 2".
5. docs/BASELINES.md — the Phase 1 numbers you must not make worse.
6. GitHub issue #4 — what differs on macOS and Windows.
7. ../AakaarIO/design-kit/ — the look of the app and of the starters.

## Order of work

1. Confirm the starting state: `main` contains the Phase 1 code and docs/tasks/phase-2.md,
   CI is green on `main`, and `../AakaarIO` exists. If any of these is missing, stop and
   say so.
2. All work goes on one branch, `phase-2`, cut from `main`. Open a draft pull request after
   P2-1. One commit (or a short series) per card, each message starting with the card id,
   for example `feat: P2-5 supervisor`.
3. Card order: P2-1, P2-2, P2-3, P2-4, P2-5, P2-6, P2-7, P2-8, P2-9, P2-10, P2-11.
4. After each card, write its report (format below) into the pull request as a comment and
   carry on to the next card. Stop and wait only where a card or this prompt says to.
5. P2-4 ends with a decision that changes P2-8. Follow the rule in the card. If the rule
   sends you to the webview route and it costs more than the card allows, stop and report;
   carry on with P2-5, P2-6 and P2-7 meanwhile, which do not depend on it.

## How to work

- The cards say what must be true at the end, not every step. Use your judgement on the
  how. Build what the card asks and no more: no settings screens, plugin systems or
  abstractions for later phases. If something feels missing, put it in your report.
- Verify by running things. A card is done when its "Accept" lines have been shown working
  on this machine (Linux, Wayland, WebKitGTK) and CI is green on its last commit, with the
  command and the relevant output in your report. If something could not be run, say "not
  run" and why. Never report a result you did not observe. If you find a report of yours
  was wrong, correct it in place and say so, as you did in Phase 1.
- Say what ran where. "Compiled and tested in CI on macOS" is a fact worth reporting. It is
  not "works on a Mac".
- Speed is a feature here. Nothing from this phase may run before the first paint. Measure
  the warm start in a release build before and after anything that touches start-up, and
  stop and report if a budget in ARCHITECTURE.md section 15 would break.
- If a card is wrong, contradicts the architecture, or needs a decision that is not yours
  (licence, cost, the app's name or identity, anything touching customer data), stop and
  ask. Carry on with any card that does not depend on the answer.
- Versions: resolve the current stable release when you install, pin exactly, commit
  lockfiles. Your memory of version numbers is not to be trusted. This applies to Node,
  pnpm, Vite and React in `toolchains.toml` and the starters too.
- This machine has 12 cores and 11 GB of RAM. Keep builds light; limit parallel link jobs
  if memory gets tight.

## Hard rules

- Touch only the paths your card lists. Work on the `phase-2` branch; do not push to `main`
  and do not merge your own pull request.
- The website repo (`../AakaarIO`) is read-only.
- Commit messages are plain. No `Co-Authored-By` lines, no generated-by footers.
- No secrets in files, commits, logs, reports or chat.
- Tests never touch the person's own files and never use the network, except tests marked
  as network tests. `HOME`, `AAKAAR_DATA_DIR` and every project a test creates are in temp
  folders. Never download a toolchain into, or create a project in, the person's real home
  or data folder to test something.
- Every child process starts through `Sandbox::spawn`, with a profile. Every path from the
  UI is made canonical and checked in the core.
- The app never runs anything from a folder because of a file in that folder. Trust is a
  row in `app.db`.
- The proxy forwards only to a dev server the supervisor started. No command takes a port
  or an address from the UI.
- Everything downloaded is checked against a checksum that is in this repo, before it is
  unpacked or run.
- Messages from a page in the preview are untrusted text.
- The UI reaches the core only through `CoreClient`.
- Licences: add no licence file. No GPL code; Zed is for reading, not copying. Report the
  licence of every new dependency, and of C code compiled into it. The starters and the
  Vite plugin are our own code: write them, do not copy a template from elsewhere.

## Report format (one per card)

- Card and verdict: done / done with caveats / blocked.
- What changed: files and a two-line summary.
- Evidence: each "Accept" line with the command run and the output that proves it, and the
  CI run.
- What ran on which system: Linux here, macOS and Windows in CI, real Mac or Windows
  computer.
- Numbers measured, against the budgets in ARCHITECTURE.md section 15 where they apply.
- New dependencies: name, version, licence, size cost.
- Not verified: what you could not run and why.
- Questions and surprises for the planner, including anything in the plan you now think
  is wrong.

## When Phase 2 is finished

Post a short summary on the `phase-2` pull request: the state of each card, each Phase 2
exit criterion from docs/ROADMAP.md as shown / not shown / not run per system, the numbers
against the budgets, and what you would change in the plan before Phase 3. Then stop. The
planner reviews and writes the Phase 3 cards from that summary.
```

## Before starting the worker

- Pull request #3 (Phase 1) is merged into `main`, and so are the plan updates that add
  `docs/tasks/phase-2.md`.
- No model key is needed for Phase 2.
- The owner's open decisions (licence and visibility, `xdiff`, the four licences) do not
  block Phase 2. A Mac and a Windows computer are wanted during it, for card P2-4.
