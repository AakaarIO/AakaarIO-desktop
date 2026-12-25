# AakaarIO Desktop — roadmap

**Links:** ← [Architecture](ARCHITECTURE.md) · → [Phase 1 task cards](tasks/phase-1.md) · done: [Phase 0 cards](tasks/phase-0.md), [Spike notes](SPIKES.md) · rules → [Decisions and rules](https://github.com/AakaarIO/AakaarIO_Web/blob/main/docs/brain/decisions-and-rules.md) (website repo)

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

Estimates assume one worker per track and a person reviewing daily. They are ranges, and
Phase 0 exists to find out early if any of them is wrong.

## Phases

| # | Phase | Outcome you can demo | Estimate |
|---|---|---|---|
| 0 | Skeleton and spikes | **Done on Linux, 2026-12-26.** The app window opens; the five riskiest assumptions, including the agent engine, are tested. Open: CI has never run, nothing on macOS or Windows, nothing with a real model | took 1 day of worker time |
| 1 | Workspace and Code mode | Open a folder, edit, search, terminal, Git. A usable light editor. Also the protocol fixes Phase 0 asked for | 2 weeks |
| 2 | Runtime and preview | New project from a starter; dependencies install; live preview with error capture | 1.5–2 weeks |
| 3 | Engine and first flows | "Build me a landing page for a bakery" → plan → approve → files change → preview updates → review diff → rewind. Starts with the Linux sandbox, the model proxy and the trimmed engine; then `quick-edit` and `build-site` flows; caching verified | 3–4 weeks |
| 4 | Cloud link | Sign in from the app; builds run on AakaarIO credits through the gateway; starters and packs from the catalog | 1.5–2 weeks |
| 5 | Ship and maintain | Preview release → approve → live URL → rollback; Maintain panel; fix a finding | 1.5–2 weeks |
| — | **Private alpha cut line** | Build, preview and ship a site end to end | 10–13 weeks from start |
| 6 | Brain, skills and full flows | Project notes and attached folders used in answers; skills chosen by segment and category; `build-app` flow with a real gate, gate-driven escalation and a walkthrough; eval set running | 2–3 weeks |
| 7 | Design | Click an element, change it, source updates; brand kit | 2–3 weeks |
| 8 | Local AI and IDE depth | Local model roles, inline suggestions, more languages, MCP servers, `aakaar acp` | 2 weeks |
| 9 | Hardening and beta | Windows sandbox and an outside security review, signed installers and updates on three systems, crash reports, onboarding | 2–3 weeks |
| 10+ | After beta | Canvas in desktop, ACP client, parallel tasks on worktrees, harness in cloud workers, mobile targets | — |

With tracks running in parallel, beta is about 15–19 weeks out; one track at a time, 19–25.
Phase 0 went much faster than estimated, so these ranges are probably high; they are revised
after Phase 1, not before.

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

### Phase 2 — Runtime and preview
- On a machine with no Node: create a project from a starter and see it running.
- Stop, restart and port conflicts are handled; no orphan processes after quit.
- A runtime error in the page appears in the app as an event with file and line.
- Clicking an element in a starter project opens its source line.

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
| Now | Choose the licence (O2; the repo was created private on 2026-12-25); protect `main` (pull request and green CI required) if the GitHub plan allows it |
| Now | Fix GitHub billing for this repo so CI can start jobs (O11) |
| Now | Confirm the app identifier `com.aakaario.desktop` and supply an icon (O10) |
| Now | Start the Apple Developer account and the Windows signing certificate (O3) |
| Before Phase 3 | Set development keys (Claude, and Sarvam if ready) as environment variables on this machine, never in files or chat. P0-8's caching check is still "not run" for lack of one |
| Before Phase 2 ends | A Mac and a Windows machine to repeat the preview, editor and stream tests (O4). Every result so far is Linux-only |
| Before Phase 4 | Review and merge the Track C pull requests in the website repo (they deploy production). Set credit prices per role from measured cost per finished task; enable 30-day data retention on the Anthropic account if Opus 5.6 is the coder (O1) |
| Before Phase 5 | Decide whether beta covers front-end apps only (O5) |
| Before Phase 9 | Arrange a Mac and a Windows machine for smoke tests (O4) |
