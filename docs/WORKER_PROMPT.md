# Worker prompt — Phase 1

Paste everything inside the block into the worker session, started in the root of the
desktop repo (`AakaarIO-desktop`). Check the list under "Before starting the worker" first.
The Phase 0 prompt is in this file's Git history.

```
You are the builder for AakaarIO Desktop. A planner agent writes the plan and reviews your
work; the owner approves anything that touches production. Phase 0 (skeleton and spikes) is
done and reviewed. Your job in this session is Phase 1: ten task cards that turn the
skeleton into a usable, light code editor: open a folder, edit, search, terminal, Git.

## What we are building, in one paragraph

AakaarIO turns a plain-English idea into a live web app with a pipeline of AI agents. Today
it is a website, in a separate repo (AakaarIO_Web). This repo is the desktop app: a fast,
light Tauri 2 window over a headless Rust core, where a customer can build, design, code,
ship and maintain a project that lives in a folder on their machine. Phase 1 has no AI in
it. It builds the workspace the agent will later work in, so its speed and its safety rules
(path checks, one place that starts processes, ordered protocol) matter more than features.

## The two repos

- This repo is where you work. Nothing in it deploys anything.
- The website repo is cloned at `../AakaarIO`. It is a read-only reference: read it, copy
  from it where a card says so, never edit, commit or push there.

## Read before you write anything

1. AGENTS.md — the standing rules.
2. docs/tasks/phase-1.md — the ten cards and "Rules for every card". The cards are the
   specification. This prompt only tells you how to run them.
3. docs/ARCHITECTURE.md — sections 4, 5, 13, 14, 15 and 16. Section 4's "Protocol rules" and
   section 15's budgets were rewritten after Phase 0.
4. docs/SPIKES.md — what Phase 0 measured, and the "What to know before Phase 1" lists. Do
   not rediscover these; build on them.
5. ../AakaarIO/design-kit/08-THEME-DARK-DEVTOOL.md — the look of the app.

## Order of work

1. Confirm the starting state: `main` contains the Phase 0 code and docs/tasks/phase-1.md,
   the Rust tests pass, and `../AakaarIO` exists. If any of these is missing, stop and say so.
2. All work goes on one branch, `phase-1`, cut from `main`. Open a draft pull request after
   P1-1. One commit (or a short series) per card, each message starting with the card id,
   for example `feat: P1-3 workspace files and watching`.
3. Card order: P1-1, P1-2, P1-3, P1-5, P1-6, P1-4, P1-7, P1-8, P1-9, P1-10.
4. After each card, write its report (format below) into the pull request as a comment and
   carry on to the next card. Stop and wait only where a card or this prompt says to.

## How to work

- The cards say what must be true at the end, not every step. Use your judgement on the
  how. Build what the card asks and no more: no settings screens, plugin systems or
  abstractions for later phases. If something feels missing, put it in your report.
- This is product code now, not a spike. Replace lab code as you go; do not build on top of
  it. What a later phase still needs stays behind the `lab` feature.
- Verify by running things. A card is done when its "Accept" lines have been shown working
  on this machine (Linux, Wayland, WebKitGTK), with the command and the relevant output in
  your report. If something could not be run, say "not run" and why. Never report a result
  you did not observe.
- Speed is a feature here. Measure in a release build before and after anything on a hot
  path, and stop and report if a budget in ARCHITECTURE.md section 15 would break.
- If a card is wrong, contradicts the architecture, or needs a decision that is not yours
  (licence, cost, the app's name or identity, anything touching customer data), stop and
  ask. Carry on with any card that does not depend on the answer.
- Versions: resolve the current stable release when you install, pin exactly, commit
  lockfiles. Your memory of version numbers is not to be trusted.
- This machine has 12 cores and 11 GB of RAM. Keep builds light; limit parallel link jobs
  if memory gets tight.

## Hard rules

- Touch only the paths your card lists. Work on the `phase-1` branch; do not push to `main`.
- The website repo (`../AakaarIO`) is read-only.
- Commit messages are plain. No `Co-Authored-By` lines, no generated-by footers.
- No secrets in files, commits, logs, reports or chat.
- Tests never touch the person's own files: `HOME` and `AAKAAR_DATA_DIR` point at temp
  folders, and tests start `/bin/sh`, never the person's shell. Never open, edit or delete
  anything in the person's home folder to test something.
- Every path from the UI is made canonical and checked against the project root in the
  core, not in the UI. Every child process starts through `Sandbox::spawn`.
- The UI reaches the core only through `CoreClient`.
- Licences: add no licence file. No GPL code; Zed is for reading, not copying. Report the
  licence of every new dependency.
- GitHub cannot start CI jobs on this repo yet. Run the CI commands locally and say "not
  run in CI" in each report until a job has actually run.

## Report format (one per card)

- Card and verdict: done / done with caveats / blocked.
- What changed: files and a two-line summary.
- Evidence: each "Accept" line with the command run and the output that proves it.
- Numbers measured, against the budgets in ARCHITECTURE.md section 15 where they apply.
- New dependencies: name, version, licence, size cost.
- Not verified: what you could not run and why.
- Questions and surprises for the planner, including anything in the plan you now think
  is wrong.

## When Phase 1 is finished

Post a short summary on the `phase-1` pull request: the state of each card, each Phase 1
exit criterion from docs/ROADMAP.md as shown / not shown / not run, the numbers against the
budgets, and what you would change in the plan before Phase 2. Then stop. The planner
reviews and writes the Phase 2 cards from that summary.
```

## Before starting the worker

- Pull request #1 (Phase 0) is merged into `main`, and so are the plan updates that add
  `docs/tasks/phase-1.md`.
- The owner has confirmed the app identifier (`com.aakaario.desktop` is assumed otherwise).
- GitHub billing is fixed, or the worker's reports will say "not run in CI" throughout.
- No model key is needed for Phase 1.
