# AakaarIO Desktop — roadmap

**Links:** ← [Architecture](ARCHITECTURE.md) · → [Phase 2 task cards](tasks/phase-2.md) · done: [Phase 0 cards](tasks/phase-0.md), [Phase 1 cards](tasks/phase-1.md), [Spike notes](SPIKES.md), [Baselines](BASELINES.md) · rules → [Decisions and rules](https://github.com/AakaarIO/AakaarIO_Web/blob/main/docs/brain/decisions-and-rules.md) (website repo)

## How we work

- **Planner** (this document's author) writes task cards, reviews every diff, and updates
  these docs. **Worker** (Claude Opus) implements one card at a time on a branch.
- Detailed cards exist only for the current phase. Later phases are outlines; the planner
  turns one into cards when the phase before it is nearly done, using what we learned.
- The app is in its own repo, `AakaarIO/AakaarIO-desktop`. Three tracks touch different
  places, so they can run in parallel without conflicts:

| Track | Where | Phases |
|---|---|---|
| **A · Core** | this repo, `crates/` | all |
| **B · UI** | this repo, `src/`, `src-tauri/` | all |
| **C · Cloud** | the website repo (`AakaarIO_Web`), `API-Server/` | 4, 5, parts of 6 |

- Tracks A and B cannot deploy anything. Track C merges deploy the website, so each Track C
  card is reviewed by the owner before merge, and the API change ships before the app change
  that needs it ([Architecture](ARCHITECTURE.md) section 12).

Estimates are in days of worker time, with a person reviewing after each phase. They were
in weeks until Phase 1; the first two phases took one and two days, so the ranges were
redone on 2026-12-29 from those two data points. They are still guesses.

## Phases

| # | Phase | Outcome you can demo | Estimate |
|---|---|---|---|
| 0 | Skeleton and spikes | **Done on Linux, 2026-12-26.** The app window opens; the five riskiest assumptions, including the agent engine, are tested. Open: CI has never run, nothing on macOS or Windows, nothing with a real model | took 1 day of worker time |
| 1 | Workspace and Code mode | **Done on Linux, 2026-12-28.** Open a folder, edit, search, terminal, Git. A usable light editor, with the protocol fixes Phase 0 asked for. Open: nothing on macOS or Windows | took 2 days |
| 2 | Runtime and preview | New project from a starter; dependencies install; live preview with error capture. Starts with the Phase 1 follow-ups, the start time, macOS and Windows in CI, and the decision on where the preview lives | 3–5 days |
| 3 | Engine and first flows | "Build me a landing page for a bakery" → plan → approve → files change → preview updates → review diff → rewind. Starts with the Linux sandbox, the model proxy and the trimmed engine; then `quick-edit` and `build-site` flows; caching verified | 6–9 days |
| 4 | Cloud link | Sign in from the app; builds run on AakaarIO credits through the gateway; starters and packs from the catalog | 3–5 days, plus the owner's review of each change to the website repo |
| 5 | Ship and maintain | Preview release → approve → live URL → rollback; Maintain panel; fix a finding | 3–5 days |
| — | **Private alpha cut line** | Build, preview and ship a site end to end | about 4–6 weeks after 2026-12-25, see the note below |
| 6 | Brain, skills and full flows | Project notes and attached folders used in answers; skills chosen by segment and category; `build-app` flow with a real gate, gate-driven escalation and a walkthrough; eval set running | 5–8 days |
| 7 | Design | Click an element, change it, source updates; brand kit | 5–8 days |
| 8 | Local AI and IDE depth | Local model roles, inline suggestions, more languages, MCP servers, `aakaar acp`; Git status for a folder inside a larger repository | 4–6 days |
| 9 | Hardening and beta | Windows sandbox and an outside security review, signed installers and updates on three systems, crash reports, onboarding | 5–8 days of worker time; the review, the signing accounts and the testers take weeks |
| 10+ | After beta | Canvas in desktop, ACP client, parallel tasks on worktrees, harness in cloud workers, mobile targets | — |

**What sets the pace now is not the worker.** Phases 0 to 5 add up to about 18–27 days of
worker time. The alpha line is later than that because of what only the owner can do: a Mac
and a Windows computer, the model keys, the review of every change to the website repo
(those deploy production), and the gateway itself. Beta is about 10–14 weeks after
2026-12-25, set by the outside security review, the signing accounts and the first testers.

## Exit criteria

A phase is done when every line is shown working, not when the code is merged.

### Phase 0 — Skeleton and spikes
- The repo `AakaarIO/AakaarIO-desktop` exists with these docs in `docs/`; the workspace
  builds; `cargo test` and the UI build pass in its CI.
- The window shows a value that came from the core through generated bindings.
- The same UI runs in a browser against `aakaar serve`.
- Spike notes in `docs/SPIKES.md` answer: iframe preview with hot reload through the
  proxy; CodeMirror 6 on a large file plus one language-server round trip; terminal and
  event stream throughput; the agent engine behind ACP (AI layer section 11); start time,
  memory and size baselines.
- Any decision in the architecture that a spike disproves is revised before Phase 1.

**Result (planner's review, 2026-12-26):** met on Linux. The planner re-ran format, Clippy,
19 Rust tests, typecheck, UI tests, the UI build and the browser test; all passed. Not met:
CI has never started a job (billing). Revised from the evidence: memory and typing budgets,
the sandbox moved from Phase 9 to the start of Phase 3, credentials kept out of the sandbox,
one engine process per session, ordered writes in the protocol. Details in
[Architecture](ARCHITECTURE.md) sections 4, 13 and 15 and [AI layer](AI-LAYER.md) sections 1, 2 and 11.

### Phase 1 — Workspace and Code mode
- Open a folder, edit a file, restart the app, the project and tabs reopen (the PDF's first
  milestone).
- File tree, fuzzy finder and search meet the section 15 budgets on a 50,000-file repo.
- Terminal runs the user's shell; resize works; closing the project kills its processes.
- Git status, diff, stage and commit without Git installed.
- Command palette reaches every action. Every child process starts through `Sandbox::spawn`.
- 2,000 writes sent without waiting arrive in order, in the window and in the browser.
- A release build has no lab command or screen. The window and the core use one app identity.
- Typing meets the interim budget; memory for "project open" is measured and recorded.
- The browser test runs in CI (needs the billing fix).

**Result (planner's review, 2026-12-29):** met on Linux; every line shown. CI ran all four
jobs green on the last commit. The planner re-ran format, Clippy with and without the lab,
53 Rust tests (60 with the lab), typecheck, 27 UI tests, the UI build and 34 browser tests;
all passed. The measurements in [Baselines](BASELINES.md) are the worker's and were not
repeated. Typing reached the final target (median 10–12 ms). Two budgets are met with
little room: warm start (361–393 of 400 ms) and memory with a project open (426–440 of
450 MB). Not met: nothing has been compiled or run on macOS or Windows. Follow-ups from
the review are card P2-1 in [Phase 2](tasks/phase-2.md).

### Phase 2 — Runtime and preview
- On a machine with no Node: create a project from a starter and see it running.
- Stop, restart and port conflicts are handled; no orphan processes after quit.
- A runtime error in the page appears in the app as an event with file and line in the
  source.
- Clicking an element in a starter project opens its source line.
- A forged command from the preview is refused even when the key is known, or the preview
  is its own webview with no commands. The probes run in CI.
- The proxy forwards only to a dev server the supervisor started. Opening a folder the app
  did not create starts nothing until the person presses Run.
- The toolchain download is verified by checksum and a bad archive is refused.
- CI builds and tests on Linux, macOS and Windows. What ran on a real Mac or Windows
  computer is stated, not assumed.
- Warm start stays within 400 ms, and memory with a preview running is measured and
  recorded.

### Phase 3 — Engine and first flows
See [AI layer](AI-LAYER.md) sections 2–4 and 7.
- The Linux sandbox passes its tests: a write outside the project fails; TCP, UDP and DNS to
  any host but the core's proxy fail; a child that starts its own session dies with the project.
- The trimmed engine is built from the lockfile and starts inside the sandbox from the
  managed Node, with the `aakaar` profile, one process per session.
- The engine holds no credential: a test reads its environment and home folder and finds
  only the placeholder. A traffic test proves it contacts nothing but the core's proxy.
- A turn streams, calls host tools over MCP, edits files and ends; the log replays to the
  same UI state.
- Works with an own key or a local server, with no cloud change.
- `quick-edit` and `build-site` flows run: plan document, approval, checklist, walkthrough.
- Plan, Ask and Auto modes behave as specified; approvals are recorded and can be denied.
- Rewind restores files and the thread to any earlier turn.
- Cache reads are non-zero on the second turn of a session for each vendor we use; the test
  stays in CI.
- `aakaar run "<prompt>" --project <dir>` does the same headless; `ScriptedEngine` tests
  cover the flow engine, every host tool and every permission path.

### Phase 4 — Cloud link
- Sign in through the browser with 2FA; token in the keychain; device visible and revocable
  on the website.
- A turn through the gateway shows credits charged and matches the ACE receipt; an empty
  wallet returns a clear top-up message.
- Role-to-model mapping changes on the server without an app release.
- Starters and packs download, verify and update.

### Phase 5 — Ship and maintain
- From a local project: preview release, health check, approve, production URL, rollback.
- Custom domain and environment variables through the existing Site Host routes.
- A Maintenance IO finding on a linked project opens as a task, is fixed locally, shipped,
  and verified on the live site.

### Phase 6 — Brain, skills and full flows
- Notes in `.aakaar/brain/` are created by the first build and updated through `remember`.
- An attached folder (for example brand assets) is found by `brain_search` and its use is
  shown in the turn.
- Skills are selected by segment and category, pinned per task, and loaded on demand; the
  first skill set covers three segments end to end.
- `build-app` runs every stage with gate evidence; a failing check sends work back to the
  responsible node; a node that fails twice on a cheaper role reruns on the stronger one;
  the walkthrough states what was and was not verified.
- The eval set runs headless and reports pass rate and credits per finished task; it is
  required before changing prompts, skills, flows, models or the engine version.

### Phase 7 — Design
- Select, edit text, colour and spacing; the source diff is minimal and correct.
- "Change this" with an element selected scopes the agent to that element.
- A brand kit set once is respected by later builds.

### Phase 8 — Local AI and IDE depth
- Local servers are detected; roles can be assigned to local models; Local-only mode makes
  no network model calls (verified by a test).
- Inline suggestions; diagnostics for TypeScript, CSS/Tailwind and Python.
- An MCP server added in settings appears as tools with permissions.
- `aakaar acp` runs as an agent inside Zed.

### Phase 9 — Hardening and beta
- Agent and dev-server processes cannot write outside the workspace on Linux and macOS
  (tests prove it); Windows restrictions documented.
- Signed, notarised installers; an update from version N to N+1 succeeds on all three.
- All section 15 budgets pass in CI; smoke test passes on real hardware.

## Things only the owner can do

| When | What |
|---|---|
| Now | **The repo is public and has no licence** (O2). Decide: back to private, or public with a licence. As it is, anyone can read the code and the plan, including the known weak points in Architecture section 13, and nobody may use it |
| Now | **`xdiff` inside `libgit2` is LGPL-2.1-or-later** and is compiled into the app (O12). Decide before the first build goes to anyone outside the team |
| Now | Approve or refuse four licences already in use: Unicode-3.0, Zlib, BlueOak-1.0.0, OFL-1.1 for the two fonts (O13) |
| Now | A Mac and a Windows computer, or people who have them, to run one command and report (O4). Phase 2 compiles and tests both in CI, which is not the same |
| Now | An icon for the app (O10; the identifier `com.aakaario.desktop` is now fixed in code). Protect `main`: pull request and green CI required |
| Now | Start the Apple Developer account and the Windows signing certificate (O3) |
| Before Phase 3 | Set development keys (Claude, and Sarvam if ready) as environment variables on this machine, never in files or chat. P0-8's caching check is still "not run" for lack of one |
| Before Phase 4 | Review and merge the Track C pull requests in the website repo (they deploy production). Set credit prices per role from measured cost per finished task; enable 30-day data retention on the Anthropic account if Opus 5.6 is the coder (O1) |
| Before Phase 5 | Decide whether beta covers front-end apps only (O5) |
| Before Phase 9 | Arrange a Mac and a Windows machine for smoke tests of every release (O4) |

Done: GitHub billing (O11; CI has run since 2026-12-27).
