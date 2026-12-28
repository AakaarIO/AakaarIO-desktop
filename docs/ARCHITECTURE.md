# AakaarIO Desktop — architecture

**Status:** plan v3, 2026-12-29: revised after Phase 1. Every number marked "measured" comes
from [Spike notes](SPIKES.md) or [Baselines](BASELINES.md), on Linux only. Replaces the two PDF proposals (`AakaarIO-Desktop.pdf`,
`AakaarIO-Desktop-Stack.pdf`) wherever they differ; section 2 lists every difference.
**Repo:** this plan lives in `AakaarIO/AakaarIO-desktop`, at `docs/`. "The website repo" means
`AakaarIO/AakaarIO_Web` (UI-Server, API-Server, Orion); paths such as `API-Server/…`,
`UI-Server/…`, `design-kit/…` and `docs/brain/…` are in that repo.
**Links:** → [Roadmap](ROADMAP.md) · [Phase 2 task cards](tasks/phase-2.md) · [Spike notes](SPIKES.md) · [Baselines](BASELINES.md) · [AI layer](AI-LAYER.md) · website repo: [System map](https://github.com/AakaarIO/AakaarIO_Web/blob/main/docs/brain/system-map.md) · [Agent workflow](https://github.com/AakaarIO/AakaarIO_Web/blob/main/docs/brain/agent-workflow.md)

## 1. What we are building

One desktop app where a customer can go from an idea to a live, maintained product without
leaving the window, and where a developer can open the same project as a fast, quiet IDE.

| Job | What the user does | Where it runs |
|---|---|---|
| **Build** | Describes the app in chat, watches the live preview, approves changes | Local harness + a model (cloud or local) |
| **Design** | Clicks things in the preview and edits them; brand kit; later the full canvas | Local |
| **Code** | Editor, terminal, search, Git, language servers | Local |
| **Ship** | Preview release → approve → production, domains, rollback | Local build, AakaarIO Site Host |
| **Maintain** | Sees incidents and SEO findings for live apps, fixes them with one click | Cloud monitors, local harness fixes |

All five work on **one project folder**. The website, pricing, billing and ORION CRM stay on the
web; the desktop links to them and never re-implements them.

### Principles

1. **Local first.** Source, Git history, dependencies, indexes and chat history live on the
   user's disk. The cloud holds accounts, credits, models, hosting and monitoring.
2. **Fast and light.** The budgets in section 15 are release gates, not wishes.
3. **One core, many surfaces.** All real work is in a headless Rust core. The window is one
   client of it; the CLI, tests and (later) cloud workers are others.
4. **Proof over claims.** Bolt's rules carry over: a check that didn't run is "not run", and
   nothing is "deployed" until the Deployer confirms it. On a desktop the checks can finally
   run for real (compile, tests, preview boot), which the server cannot do today.
5. **No lock-in.** A project is a plain folder and a Git repo. A human developer can take over
   with any editor.
6. **Untrusted by default.** Generated code, model output, web content and tool results are
   data. Anything that can hurt the machine or go public needs a rule or the user's approval.

## 2. Decisions

| # | Decision | The PDFs said | Why |
|---|---|---|---|
| D1 | **Tauri 2 shell + Rust core. Do not fork Zed.** | Tauri 2 | See "Why not fork Zed" below |
| D2 | **Headless core** as its own crates with a CLI; the Tauri app is a thin client | Rust commands inside `src-tauri` | Testable without a window; reusable in cloud workers; lets us swap the shell later |
| D3 | **The agent loop runs on the device.** The cloud is a metered model gateway plus platform services. The loop itself is DeepSeek Harness (`dsh`) run as a sidecar behind ACP; flows, gates, approvals and checkpoints are ours ([AI layer](AI-LAYER.md)) | Cloud agents plan and send file requests | One HTTPS stream per model turn instead of a cloud↔device round trip per tool call; works with local models and offline; the gateway is stateless, which fixes the "long LLM jobs inside the API process" problem in [system-design](https://github.com/AakaarIO/AakaarIO_Web/blob/main/docs/brain/system-design.md) |
| D4 | **CodeMirror 6**, not Monaco | Monaco | About a tenth of the bundle, fast on WebKit (macOS and Linux webviews), first-party merge view for reviewing agent edits, first-party LSP client. Monaco is built for Chromium and VS Code |
| D5 | **rusqlite** (bundled SQLite), not SQLx | SQLx | We need FTS5 and a vector extension, not async pooling; smaller and faster to build |
| D6 | **libgit2 (`git2`) built in**; ripgrep's libraries (`ignore`, `grep`) in-process | Git CLI and ripgrep binary | Customers don't have Git installed. No external binaries on the hot path |
| D7 | **Toolchains are downloaded on demand** (Node + pnpm, `uv` for Python), never bundled | "Detect runtimes" | Customers have no Node. Small installer. pnpm's shared store removes most of the 500 MB-per-project dependency cost the PDF measured |
| D8 | **Preview through a local proxy in a sandboxed iframe** | Not specified | Isolation from the app, plus one place to capture errors and support click-to-edit |
| D9 | **Internal protocol shaped like ACP**; MCP client; ACP server and client later | Not specified | Our agent works inside Zed and JetBrains; other agents work inside our app. This is how we get "Zed" without owning a fork |
| D10 | **The gateway forwards each vendor's own protocol** (Anthropic, OpenAI, Gemini, Sarvam) and swaps in our keys. Local servers use the OpenAI-compatible format | Not specified | Keeps each vendor's caching, thinking and tool features; the engine already has the adapters |
| D11 | **Brain = Markdown in the repo + a rebuildable local index** | Not specified | Same pattern as `docs/brain` and the "log is the source, everything else is derived" rule |
| D12 | **Git is the sync protocol.** No custom file sync | "Optional sync" | Backup, team sync and cloud fixes all become push, pull and branches |
| D13 | **Its own repo, `AakaarIO/AakaarIO-desktop`** (owner decision, 2026-12-25), with its own CI and releases. Cloud work for the desktop stays in the website repo | `Desktop/` inside the website repo | A desktop push can never deploy the website; the repo can have its own visibility and licence; workers here cannot touch production. The cost is that an API change and its client change are two pull requests, so the cloud contract is kept in step by the rules in section 12 |
| D14 | React 18.3, TypeScript, Vite, Tailwind 4, Zustand, xterm.js, `notify`, `portable-pty`, `keyring`, Tokio, `reqwest` | Same | Agreed. Version pins in the PDF are a starting point: resolve the current stable at scaffold time and pin exactly |

### Why not fork Zed

| | Fork Zed | Tauri + our core (chosen) |
|---|---|---|
| Licence | Editor is GPL-3.0, so our app becomes GPL-3.0 | Our choice (O2) |
| UI language | GPUI (Rust). None of our React UI or the canvas engine carries over | React; reuse from the website repo: `UI-Server/app/editor/_engine`, `app/code` pieces, design kit |
| Live preview and canvas | Zed has no web preview; embedding a webview in GPUI is our own platform work on three OSes | Native: the shell *is* a webview |
| Upkeep | Rebase on a codebase of 200+ crates that changes daily | Our code only |
| Editor speed | Best there is | Good, not Zed. Budgets in section 15 |
| Time to first beta | Months before the first AakaarIO feature | Weeks |

What we take from Zed anyway:

- **The feel:** one window, few panels, command palette first, keyboard for everything, agent
  edits reviewed as one continuous diff.
- **The protocols:** ACP, MCP, LSP, Tree-sitter. All open.
- **The architecture habit:** nothing heavy on the UI thread; scanning, search, diffing and
  Git happen in Rust on background threads.
- **An exit:** developers who want Zed's editor use Zed itself with the AakaarIO agent over
  ACP. If we ever want a native shell, GPUI is Apache-2.0 and the core does not change.

**Rule for workers:** read Zed for ideas, never copy code from its GPL crates into this repo.

## 3. System overview

```mermaid
graph TD
  subgraph Device
    UI[UI: React in the Tauri webview<br/>Build · Design · Code · Ship · Maintain]
    PV[Preview iframe<br/>sandboxed, no app access]
    subgraph CORE [aakaar core: Rust, headless]
      H[Harness<br/>agent loop · tools · workflows · gate]
      M[Models<br/>router + adapters]
      B[Brain<br/>notes · index · retrieval]
      W[Workspace<br/>files · search · Git · checkpoints]
      R[Runtime<br/>toolchains · processes · PTY · LSP]
      PX[Preview proxy]
      P[Permissions + sandbox]
      C[Cloud client]
      DB[(SQLite)]
    end
    CLI[aakaar CLI<br/>run · acp · serve]
    CH[Child processes<br/>dev server · shells · language servers · MCP servers]
    LM[Local model server<br/>Ollama · LM Studio · llama.cpp]
  end
  subgraph Cloud [AakaarIO Cloud: existing FastAPI]
    GW[Model gateway + ACE credits]
    AU[Auth + devices]
    CAT[Catalog: templates · packs]
    SH[Site Host / Deployer]
    MIO[Maintenance IO]
  end
  UI <-->|typed commands + event channels| CORE
  CLI --> CORE
  PV --> PX --> CH
  R --> CH
  H --> M
  M --> LM
  M -->|HTTPS stream| GW
  C --> AU & CAT & SH & MIO
  H --> W & B & R & P
```

### From prompt to live app

1. The user types a request. The harness classifies it: quick edit, or a full build.
2. The harness builds context from the brain (project notes, repo map, relevant files) and
   calls the model for the current role through the router.
3. The model streams text and tool calls. Each tool call passes the permission check, runs
   (sandboxed where it executes code), and its result goes back to the model.
4. Before the first write of a turn the core takes a checkpoint. Every event is appended to
   the session log; the UI renders from that log.
5. The runtime installs dependencies and starts the dev server. The preview shows it through
   the proxy. Console and build errors flow back as events the agent can read.
6. For a full build, Bolt's gate runs real checks and records evidence per stage.
7. Ship: build, upload to Site Host, preview release, health checks, the user approves,
   production, register with Maintenance IO.

## 4. Processes and code layout

```
AakaarIO-desktop/
  crates/
    protocol/   Types for commands and events. Source of the generated TypeScript bindings.
    core/       Workspace, files, search, Git, checkpoints, runtime, PTY, LSP, preview proxy,
                permissions, sandbox, storage.
    harness/    Flow engine, gate, engine host (ACP client, sidecar lifecycle), host tools
                as an MCP server, skills resolver, model roles, sessions and the event log.
    brain/      Notes, sources, index, retrieval.
    cloud/      API client: auth, gateway, credits, catalog, deploy, maintenance.
    cli/        The `aakaar` binary: `run`, `serve`, `acp`, `doctor`.
  src-tauri/    Tauri shell. Thin: window, menus, updater, deep links, and one adapter that
                forwards commands and channels to the core.
  src/          React UI.
  scripts/      Bindings, budget checks, release helpers.
  spikes/       Throwaway experiments. Not part of the workspace build.
  docs/         This plan, task cards, spike notes.
```

- Nothing is shared with the website repo by path. Code we reuse from it (design tokens,
  file tree, command palette) is copied in once and then owned here. If the canvas engine is
  shared later, it is published from the website repo as a package.

- The shell links the core **in-process**. No sidecar: one fewer process and no extra IPC hop.
  Untrusted work already runs in child processes.
- Start with these six crates and do not split further until a crate hurts.
- The agent engine (`dsh`) is a Node sidecar started by the core when the first session
  opens. It uses the Node runtime the app downloads for projects, so it adds nothing to the
  installer.
- **Bindings are generated** from `protocol` with ts-rs. Nobody hand-writes a command type on the TypeScript side.
- **The UI talks to the core through one `CoreClient` interface** with two transports:
  Tauri IPC in the app, and a local WebSocket to `aakaar serve` in development. The UI
  therefore runs in a normal browser against the real core, which is how agents and
  Playwright test it.
- Streams (agent events, terminal output, logs) use Tauri channels. The core coalesces
  bursts into frames before sending, so the webview never drowns: 16 ms for events, 4 ms for
  terminal output (measured: 100 MB in 1.5 s at 60 fps).
- **Protocol rules, from Phase 0:**
  - Calls run at the same time and can overtake each other (measured: up to 95 of 2,000
    letters out of place). Anything where order matters (terminal input, language-server
    messages, agent input) goes through an ordered write that the protocol guarantees.
  - `subscribe` resolves only when the stream is live, and rejects with the reason if it
    cannot start.
  - Every long-lived thing (terminal, language server, preview, session) has an id. No
    command acts on "the most recent one".
  - Streams that can flood have flow control: the UI acknowledges what it has drawn and the
    core stops reading at 1 MB outstanding.
  - Lab commands and screens exist only in builds with the `lab` feature, never in a release.

## 5. Core services

| Service | What it does | Built on |
|---|---|---|
| Workspace | Project registry, open/reopen, per-project settings, file tree (lazy), read/write with path checks | `ignore`, `notify` |
| Search | Fuzzy file finder; streaming full-text search | `nucleo`, `grep` crates |
| Git | Status, diff, stage, commit, branch, push/pull with a keychain token | `git2` (vendored libgit2) |
| Checkpoints | Snapshot before each agent turn; rewind files and chat to any point | Shadow Git dir in app data; never touches the user's history |
| Runtime | Toolchain download and verification; process supervisor (ports, logs, health, kill the whole tree) | Tokio |
| Terminal | Real shells for the user; separate from agent commands | `portable-pty`, xterm.js |
| Languages | Starts language servers, shares one connection between the editor and the agent's `diagnostics` tool. For TypeScript we use TypeScript 7's own server (`tsc --lsp`; measured hover 78 ms against about 850 ms) and write the missing piece ourselves: it reports mistakes only when asked, and CodeMirror's client never asks. Projects on TypeScript 6 or older fall back to `typescript-language-server` | LSP over the same channel layer |
| Preview proxy | Reverse proxy to the dev server incl. WebSocket; injects the bridge script | `hyper` |
| Permissions | Rules, modes, approval prompts, audit | Section 13 |
| Storage | App database, per-project database, migrations by `user_version` | `rusqlite` |

## 6. Harness

> **Read [AI layer](AI-LAYER.md) first.** It decides the engine (`dsh` behind ACP), planning,
> flows, skills, the gateway shape and the cost techniques. This section still describes
> what the host owns: the event log, the tool surface (now served to the engine over MCP),
> modes and the Bolt contracts. Where the two differ, AI layer wins.

The harness is a durable state machine over an event log, like `boss_runs`, not one long
model conversation held in memory.

### 6.1 Sessions and the event log

- A **session** is one thread in one project. A **turn** is: user message → model → tools →
  … → final answer.
- Every step is one row in `events` (append-only): `session_id, seq, ts, kind, payload,
  schema_version`. Kinds: `user_message`, `assistant_message`, `tool_call`, `tool_result`,
  `permission`, `checkpoint`, `plan`, `stage`, `gate_result`, `usage`, `error`.
- The UI is a pure view of the log. Close the app mid-turn, reopen, and the session resumes.
- This is the device half of the `interaction_events` design in
  [system-design](https://github.com/AakaarIO/AakaarIO_Web/blob/main/docs/brain/system-design.md): the same fields, the same two consent flags
  ("use for my project context", "may be used for training"), uploaded only with consent.
- Event kinds mirror ACP's session updates (message chunks, tool calls and their updates,
  plans, permission requests), so the ACP adapter is a mapping, not a second model.

### 6.2 Tools

A small fixed set. Each tool declares whether it reads, writes, executes or goes outside
the machine; permissions key off that.

| Tool | Class | Notes |
|---|---|---|
| `read`, `glob`, `grep` | read | Workspace only |
| `edit`, `write` | write | Search-and-replace patches; fails loudly when the target text is not found |
| `shell` | execute | Sandboxed; for installs, builds, tests, scripts |
| `preview` | execute | Start, stop, status, recent logs, console and network errors, later a screenshot |
| `diagnostics` | read | Type and lint errors from the language servers |
| `git` | read / write | Status, diff, commit. Push is its own approval |
| `brain_search`, `remember` | read / write | Section 8 |
| `plan`, `ask_user` | none | Visible plan; questions with choices |
| `task` | — | Runs a subagent with its own context and a narrower tool list |
| `deploy` | external | Preview release is allowed by rule; production always asks |
| `design` | write | Element-scoped edits from Design mode (Phase 7) |
| MCP tools | declared | User-added servers; treated as external until the user trusts them |

### 6.3 Modes

| Mode | Edits | Commands | Default for |
|---|---|---|---|
| **Plan** | none | none | "Explain", "what would you do" |
| **Ask** | each change shown for approval | each command asks | Code mode |
| **Auto** | applied, reviewable, rewindable | project's known commands (install, dev, build, test, lint) run in the sandbox; anything else asks, with a plain-language reason | Build mode |

Customers cannot judge a shell command, so Auto must be safe by construction: sandbox plus
checkpoints plus a known-command list, not a wall of prompts.

Phase 0 showed the engine asks only for access *beyond* the project; edits, commands and
network use inside it run without a request. So the modes are enforced by us, not by the
engine: Plan mounts the project read-only in the sandbox; Auto relies on the sandbox and
checkpoints; Ask needs either an engine setting that asks per change, or becomes "review
each change after it is made, rewind what you reject". The first Phase 3 card settles which.

### 6.4 Build workflow: Bolt on the desktop

A full build is a **workflow**: staged subagents with contracts, supervised by Bolt. The
contracts are the ones in `API-Server/PIPELINE.md`, ported as Rust types: `AgentHandoff`,
`StageSubmission`, `BoltDecision`, the stage states, dependency rule, no self-approval,
bounded retries, invalidation.

```
intake → blueprint → backend ‖ frontend → integration → verify → preview release
       → [user approves] → production → Maintenance IO → (SEO) → delivery report
```

| Boss check | On the server today | On the desktop |
|---|---|---|
| Compilation / types | `not_run` (no toolchain) | `tsc`, build |
| Static analysis | partial | ESLint, language-server diagnostics |
| Security scan | contract-level | Secret scan, dependency audit |
| Unit and integration tests | scripted | Real test run |
| Performance | none | Bundle size, preview boot time |
| Container / build artefact | not built | Production build, checksummed |
| Deploy readiness | Site Host health | Local boot + Site Host preview health |

- Phase 6 calls the existing cloud Blueprint agent (`/api/v1/app/agents/blueprint`) for the
  blueprint and stores `blueprint.json` in the project. Offline, a local planning prompt
  produces a smaller blueprint in the same schema.
- Quick edits ("make the header sticky") skip the workflow and run as a normal turn.
- Later: several tasks at once, each on its own Git worktree (the same way we work with
  Herdr panes today).

### 6.5 Context

- A stable prefix (system prompt, tool list, project rules, brain core, repo map) so
  provider prompt caching works; the cloud's `prompt_cache.py` already splits on this line.
- Per-role token budgets; old turns are summarised by the `fast` role when the budget is hit.
- Project rules come from `.aakaar/rules.md`, and `AGENTS.md` / `CLAUDE.md` if present.
- **Packs** (stack guides, design systems, starters) come from the cloud catalog, versioned
  and cached. `design-guide.md`, `backend-standards.md` and the Apple / xAI design systems
  become the first packs, so prompts improve without an app release.

### 6.6 MCP and ACP

- **MCP client** (Phase 8): users add tool servers; each tool gets a permission class.
- **ACP server** (`aakaar acp`, Phase 8): the AakaarIO agent inside Zed, JetBrains and others.
- **ACP client** (after beta): run Claude Code, Codex or Gemini CLI as a thread in our app.

## 7. Models

```
harness ── role ──▶ router ──▶ adapter ──▶ AakaarIO gateway │ local server │ user's own key
```

- **Roles, not model names.** `planner`, `coder`, `fast` (apply, summarise, classify),
  `complete` (inline suggestions), `embed`. Settings map each role to a provider and model,
  per user and per project.
- **Adapters** are the engine's: Anthropic, OpenAI, Gemini and OpenAI-compatible (Sarvam,
  Ollama, LM Studio, llama.cpp). We point them at the gateway.
- **Gateway** (new, in API-Server): one pass-through route per vendor protocol under
  `/api/v1/gateway/<vendor>/…`, plus `GET /api/v1/gateway/models` returning the role map, so
  we can change models without shipping an app. Every call is an ACE task grouped by
  session: reserve, meter from the vendor's usage numbers (cache reads included), settle,
  `X-Credits-Charged`, and `402` with the shortfall when the wallet is short. Existing
  guardrails and rate limits apply here. Details: [AI layer](AI-LAYER.md) section 6.
- **Local models.** Detect Ollama, LM Studio and llama.cpp servers, list their models, probe
  tool-calling support and context size. v1 does not ship an inference engine. A managed
  one-click local runtime is a later, opt-in download.
- **Routing presets.** *Cloud* (default), *Hybrid* (`fast`, `complete`, `embed` local; the
  rest cloud), *Local only* (nothing leaves the machine; labelled experimental for builds).
- **Honest cost.** Each turn shows the credits it used; a full build shows ACE's estimate
  before it starts.

**Models (decided 2026-12-25):** paid Claude, OpenAI and Gemini keys plus Sarvam-105B through
the startup programme, all held by the gateway. The role map and how it is tuned are in
[AI layer](AI-LAYER.md) sections 6 and 9.

## 8. Brain

Three layers, with one rule: files are the truth, everything else can be rebuilt.

| Layer | What | Where |
|---|---|---|
| **Notes** | `project.md` (what, for whom), `design.md` (brand, tokens, voice), `decisions.md`, `stack.md`, plus `blueprint.json` | `.aakaar/brain/` in the project, in Git, readable and editable by people |
| **Sources** | Folders and files the user attaches: brand assets, documents, an old site, a product list. Read-only | Stay where they are; registered per project |
| **Index** | Full-text (FTS5), code symbols and a repo map (Tree-sitter), optional embeddings (sqlite-vec), session summaries | Per-project SQLite in app data; rebuilt from files |

- **Read path:** a short core (project note, rules, repo map) is always in context; the agent
  pulls the rest with `brain_search`.
- **Write path:** the agent proposes note changes with `remember`. They are ordinary file
  edits: visible in the diff, rewindable, and the user can edit them by hand.
- **User brain:** `~/.aakaar/brain/` for preferences and brand kits shared across projects.
- Embeddings are optional. Without a model the brain still works on full-text and symbols;
  with one (local or cloud `embed` role) search gets better. Changing the embedding model
  just rebuilds the index.
- The UI shows exactly which notes and files went into a turn.

## 9. Runtime and preview

- **Toolchains.** Download pinned Node and pnpm, and `uv` for Python, into app data, verified
  by checksum. If the user already has toolchains and the project asks for them (lockfile,
  `packageManager`), use those in Code mode.
- **Starters.** New projects come from catalog starters (static site, React app, full-stack),
  never from an empty folder, so the first preview is seconds away and the agent edits a
  known-good base.
- **Supervisor.** One place starts every child process, in its own process group (job object
  on Windows), with a port, a log ring buffer, a health probe and a clean kill of the whole
  tree on stop, project close and app exit.
- **Preview.** The dev server is reached only through the proxy at `127.0.0.1:<random port>`,
  shown in an iframe with a `sandbox` attribute. In development builds the proxy injects a
  bridge script that:
  - reports runtime errors, failed requests and console errors as events ("Fix this" chip;
    the agent's `preview` tool reads the same data);
  - supports **click-to-select**: a small Vite plugin in our starters stamps elements with
    their source file and line, so a click opens the code, attaches the element to the
    prompt, or feeds the Design inspector.
- **Screenshots** for visual checks come later through each platform's webview snapshot API.
- **Measured in Phase 0 (Linux):** hot reload reaches the screen in 26–48 ms through the
  proxy. The proxy rewrites `Host`, so it does the DNS-rebinding check itself. The window
  must not set a background colour (WebKitGTK paints it into every frame). The proxy only
  ever fronts a dev server the supervisor started, never a port named by the UI.

**Decided for Phase 2** (2026-12-29):

- **Trust.** A project the app created starts its dev server when opened. Any other folder
  starts nothing until the person presses Run. Trust is a row in `app.db` for that folder,
  never a file inside the project.
- **Whose Node.** Dev servers and installs get the managed Node and pnpm first in `PATH`.
  The person's terminals get them last: their own tools win, and a person with none still
  has `node`. One managed Node serves the dev servers and, from Phase 3, the engine.
- **Installs** use the lockfile exactly and do not run dependency scripts, except for the
  packages a starter lists. The package store is shared between projects.
- **Ports.** The core chooses the port and keeps it for a project between runs when it is
  free, so the page's saved data survives a restart.
- **Starters** are two for now (`site`, `react-app`), built into the app until the catalog
  of Phase 4. A full-stack starter, Python and `uv` wait for the `build-app` flow.
- **Other people's projects.** Preview is set up for Vite and Next.js projects. For anything
  else the app says so, and the terminal works as before.
- **Where the preview lives** is decided by card P2-4 (section 13, first row).

## 10. Design

| Step | What | Phase |
|---|---|---|
| Visual edit | Select in the preview → inspector (text, colour, spacing, type) → the change is written to source, or sent to the agent scoped to that element | 7 |
| Brand kit | Colours, fonts, logo, voice in `design.md` and a tokens file the agent must use | 7 |
| Canvas | The CanvasIO Studio engine (`UI-Server/app/editor/_engine`) published from the website repo as a package and used by both web and desktop, with "Continue to Code" | after beta |

Follow the website repo's `design-kit/` for the app's own look: `08-THEME-DARK-DEVTOOL.md` tokens, orange
accent, crisp 150–650 ms motion, no blur filters, no decorative animation in the workspace.

## 11. Ship and maintain

**Ship.** The existing Site Host API is the only path to production.

1. Gate passes locally (build, checks).
2. Upload source to `POST /api/v1/app/sitehost/deployments` (works today; the server builds).
   Later: upload the locally built, checksummed bundle to save server CPU.
3. Preview release, health checks, the user approves, production, rollback if unhealthy.
4. Domains, environment variables and history use the existing routes. Secrets go to the
   Site Host vault, never into the repo.

**Maintain.** Maintenance IO keeps monitoring in the cloud. The desktop shows incidents, uptime
and SEO findings for linked projects. "Fix with Bolt" turns a finding (Miso's handoff:
evidence, cause, success criteria, risk) into a local task on a branch, through the gate and a
preview release; after production, Miso re-checks the live site.

**Known gap, not caused by desktop:** generated backends are not hosted and no database is
provisioned. Full-stack apps will run locally from day one, but shipping them needs cloud
work (container hosting, managed database). Section 19.

## 12. Cloud contract

New or changed in API-Server, in the website repo. Everything else is reused as it is.

| Area | Endpoint | Notes |
|---|---|---|
| Desktop sign-in | `GET /auth/desktop/authorize`, `POST /auth/desktop/token`, `POST /auth/desktop/revoke` | OAuth authorization code + PKCE with a loopback redirect. The browser handles password, Google and 2FA. Short access token, rotating refresh token bound to a device row. Devices listed in Settings; "log out everywhere" covers them |
| Model gateway | `/api/v1/gateway/<vendor>/…`, `GET /api/v1/gateway/models` | Section 7 and [AI layer](AI-LAYER.md) section 6 |
| Credits | Existing ACE routes | Balance, estimate, receipts |
| Projects | Link a local project id to a cloud project | Needed for deploys, maintenance, catalog |
| Catalog | Starters and packs, versioned with hashes | Extends `app/catalog` |
| Deploy, maintenance | Existing `sitehost` and `maintenance` routes | Prebuilt-bundle upload later |
| Events | Opt-in upload of consented `interaction_events` | After beta |
| Client version | `X-Aakaar-Client: desktop/<version>`; `426` below the minimum | Desktop clients update slowly; the API must stay compatible with the last N versions |

Gateway and desktop auth are separate, API-Server-only work and can be built in parallel
with the Rust core (Track C in the roadmap).

**Keeping two repos in step.** The API and the app now ship from different repos, so:

- Track C work happens in the website repo under that repo's rules. A merge to its `main`
  deploys production, so every Track C card is reviewed by the owner before merge.
- The API ships first and stays backwards-compatible. The app change follows and must work
  against both the old and the new API until the old one is gone.
- The endpoints the app uses are written down once, in `docs/CLOUD-CONTRACT.md` in this repo
  (created with the first Track C card). The `cloud` crate's tests run against recorded
  responses from the real API; a recording that no longer matches fails CI here.
- `X-Aakaar-Client` and the `426` response (table above) are how the API retires old app
  versions.

## 13. Security

| Threat | Defence |
|---|---|
| Generated app attacks the desktop app | Preview is a cross-origin sandboxed iframe behind the proxy; Tauri capabilities expose commands to the app's own origin only; strict CSP. **Known weak point (measured):** on WebKitGTK a frame can reach Tauri's IPC entry points, and only Tauri's per-launch key stops a forged command. Tauri also prints that key to stderr when it receives a wrong one. So: the app's stderr never goes anywhere the preview, the agent or a crash report can read; the forged-command probes run on every Tauri upgrade; and Phase 2 must show that a forged command is still refused when the key is known (card P2-4). The rule: refused on every system that ran the test, and the preview stays a sandboxed frame; not refused anywhere, or not run on a system, and the preview is its own webview with no commands on every system |
| Agent or generated code damages the machine or sends data out | Workspace-only file access (canonical paths, no symlink escapes); every child process starts through one `Sandbox::spawn(profile, …)` call. **Our sandbox is the outer one and limits both files and network:** the engine's own sandbox stops writes outside the project but lets its shell reach any host and read any file the engine can see (measured). Inside our sandbox the only reachable address is the core's own proxy |
| Credentials stolen by a command the agent runs | No credential ever enters the sandbox. The engine is given a placeholder; the core's model proxy adds the real token on the way out ([AI layer](AI-LAYER.md) A10) |
| A folder makes the app run something | Opening a folder runs nothing from it. A dev command starts only for a project the app created, or after the person presses Run; that trust is stored in `app.db`, not in the folder. The file system's root, the home folder itself and the app's data folder cannot be opened as projects. The file commands refuse `.git`; only the Git commands reach it |
| Bad change | Checkpoint before every turn; one-click rewind; Git |
| Prompt injection (web pages, files, MCP results) | Tool results are marked as data; actions that leave the machine or go public never auto-approve in any mode; same wrapping as `prompt_safety.py` |
| Secrets leak to a model or log | `.env` values are never sent (keys only); redaction in logs and events; secret scan before deploy; tokens only in the OS keychain |
| Stolen token | Short access tokens, rotating refresh tokens, device revocation |
| Tampered update or toolchain | Signed updates (Tauri updater); checksums on every download |

**For the first Phase 3 cards (from the Phase 1 review):** the path checks make a path
canonical and then use it, which is two steps. Nothing can get between them today. Once the
agent runs commands in the project, it could swap a folder for a link in that gap, so the
file commands must then open files relative to the project folder in one step, or the
sandbox must make such a link useless.

Always ask, in every mode: production deploy, `git push`, reading outside the workspace,
adding an MCP server, sending a file from a Source to a cloud model for the first time.

**When the sandbox arrives** (changed after Phase 0; it was all in Phase 9):

| Step | When |
|---|---|
| Single spawn call, pass-through. The user's own terminal and language servers stay unrestricted, as in any editor | Done in Phase 0 |
| Linux sandbox for dev servers, agent commands and the engine: project-only writes, no network except the core's proxy, every descendant killed on stop | **First cards of Phase 3, before the engine runs any model output** |
| macOS (Seatbelt) | Before the first macOS build goes to a tester |
| Windows (job objects, restricted tokens), and an outside review | Phase 9 |

The Linux sandbox card is a spike with tests, not a given. The Phase 0 recipe (user, process
and network namespaces through `bwrap`) works on this machine, but some distributions block
unprivileged user namespaces; the card must name a fallback (Landlock plus seccomp) and say
what it cannot stop. Its tests: a write outside the project fails; TCP, UDP and DNS to any
host but the proxy fail; a child that starts its own session still dies with the project.

## 14. Storage

| What | Where |
|---|---|
| Project files, Git, `.aakaar/` (`project.toml`, `rules.md`, `brain/`) | The project folder (default `~/AakaarIO/<name>`) |
| Projects list, settings, model roles | `app.db` in the OS app-data folder |
| Sessions, events, index, checkpoint metadata | One `project.db` per project in app data |
| Checkpoint snapshots | Shadow Git dir per project in app data |
| Toolchains, pnpm store, pack cache | App data, shared across projects |
| Tokens and keys | OS keychain |

Nothing derived is committed. Deleting app data loses chat history and indexes, never code.

## 15. Performance budgets

Measured on a mid-range laptop and on Linux WebKitGTK, our slowest webview. Checked in CI
from Phase 0.

| Metric | Budget |
|---|---|
| Installer download | ≤ 30 MB for `.deb`, `.dmg` and `.exe` (measured: `.deb` 5.9 MB). An `.AppImage` carries its own web engine, so it is recorded and not held to this |
| Cold start to a usable window | ≤ 1.0 s (warm ≤ 0.4 s, as the median of twenty starts). Measured after Phase 1: 553–643 ms cold, 361–393 ms warm, up from 309–365. Nothing added after Phase 1 may run before the first paint |
| Memory, empty window after 10 s | ≤ 350 MB. Measured 317–330 MB, most of it WebKitGTK. Phase 1 looked for cheap savings and found none worth keeping |
| Memory, project open with editor and terminal, no agent session | ≤ 450 MB, with files of ordinary size open. Measured 426–440 MB on a 50,000-file project. Very large files are outside this budget: two files of 50,000 lines take 598–644 MB (recorded, revisited in Phase 8) |
| Memory, the app with a preview running | To be measured in Phase 2 and budgeted then. The dev server and Node are the project's own memory and are recorded separately |
| Memory, with one agent session | ≤ 700 MB. One engine process is 194–228 MB (measured). One session at a time by default; the engine stops after five idle minutes |
| First-run download (Node runtime + engine) | ≤ 80 MB, with progress shown. Measured 52 MB with a trimmed engine; the full engine is at least 251 MB, so trimming is required |
| Initial UI JavaScript | ≤ 300 KB gzipped; editor, terminal, diff and canvas load on demand |
| Typing in a 50,000-line file | Median ≤ 16 ms and worst ≤ 60 ms per key. Measured after Phase 1: 10–12 and 40–46 ms, also while a search runs |
| File finder in a 50,000-file repo | first results < 50 ms (measured 1–2 ms) |
| Full-text search | first results < 100 ms, streaming (measured 31–35 ms) |
| Agent stream | 60 fps while streaming; no dropped input |

Memory budgets are in MB of 1,000,000 bytes, as `scripts/baseline.py` reports them, on Linux
with a graphics card. Nothing here is measured on macOS or Windows yet. A customer's whole
session is more than the app: a dev server and a language server add several hundred MB,
so the target machine is 8 GB.

Rules that keep it so: the editor buffer lives in the webview and saves are debounced;
no synchronous IPC on a hot path; lists are virtualised; the file tree is lazy; indexing
is incremental and pauses while the user types; no feature ships without checking the budget.

## 16. The window

```
┌──────────────────────────────────────────────────────────────────────┐
│ ▣ Project ▾     [ Build | Design | Code ]      ● Running   Ship ▸    │
├────────────────┬─────────────────────────────────────────────────────┤
│ Agent thread   │ Build:  live preview                                │
│ (Files, Search,│ Design: preview + inspector                         │
│  Git in Code)  │ Code:   editor tabs, terminal dock                  │
├────────────────┴─────────────────────────────────────────────────────┤
│ branch · checkpoint · problems · model · credits                     │
└──────────────────────────────────────────────────────────────────────┘
```

- One window, three zones, no nested toolbars. Everything is reachable from the command
  palette; every panel has a key.
- The three modes are views of the same project and the same agent thread. Maintain and
  project history open as panels, not as separate apps.
- Build mode hides files, terminals and Git words entirely. Code mode hides nothing.
- Reuse from the website repo where it fits (copied in, see section 4): `app/code/_components` (file tree, command palette,
  layout), mascots (Arix, Bolt, Miso) for agent identity, the credits components.

## 17. Repo, CI and releases

- The app has its own repo, `AakaarIO/AakaarIO-desktop`. Nothing in it deploys the website.
  Work still goes through branches and pull requests, with `main` kept green.
- CI (set up by P0-1) runs on every pull request and on `main`: Rust format, Clippy and
  tests; UI typecheck, tests and build; budget checks. The three-OS package build runs on
  `v*` tags and on demand.
- Releases: release-please in this repo, one package, starting at `0.1.0`, with its own
  changelog. Signed installers and a signed updater feed. Channels: nightly, beta, stable.
- If the repo is private, CI minutes are metered, and macOS and Windows runners cost several
  times a Linux minute. Until Phase 9 the three-OS build runs on tags and on demand only.
- The website repo is cloned next to this one (`../AakaarIO`) as a read-only reference for
  workers. Only Track C cards change it.
- Builds on this machine (12 cores, 11 GB RAM): use the `mold` linker and `sccache`, keep
  debug info low for dependencies. Avoid crates that pull in a browser or a model runtime.

## 18. Testing

| Level | How |
|---|---|
| Crates | Unit and integration tests against temp folders and temp Git repos |
| Harness | A `ScriptedProvider` replays model output, like the server's offline Boss tests. Golden event logs |
| End to end, headless | `aakaar run --provider scripted` on a starter project: edit, checkpoint, rewind, gate |
| UI | Vitest for stores; Playwright in a normal browser against `aakaar serve` |
| App | A short smoke run per OS on release builds: open, edit, reopen, preview |
| Quality over time | A fixed set of build prompts run headless; gate results are the score. Run before changing prompts, packs or default models |

## 19. Risks and decisions for the owner

| # | Item | Recommendation |
|---|---|---|
| O1 | **Models and cost.** Resolved: paid Claude, OpenAI, Gemini keys and Sarvam. Still open: credit prices per role in ACE, and enabling 30-day data retention on the Anthropic account if Opus 5.6 is the coder | Set prices before Phase 4 from measured cost per finished task |
| O9 | **Engine risk.** `dsh` is a developer preview, unaudited, with breaking changes announced, and uploads session data by default | Pin the version, run it inside our sandbox, turn uploads off and test that they are off, keep the ACP seam so it can be replaced. P0-8 decides |
| O2 | **Visibility and licence of the desktop repo.** It was created private and is public since Phase 1, with no licence file. So anyone can read the code and these plans, including the weak points named in section 13, and nobody has the right to use it | Decide one way or the other. Public needs a licence and a decision on what stays out of the repo (skills, prompts and evals are product value). Private costs CI minutes for macOS and Windows. Either way, no Zed (GPL) code |
| O12 | **`xdiff` in `libgit2`.** `libgit2` is under GPL-2.0 with a linking exception, which was approved. Its diff code, `xdiff`, is LGPL-2.1-or-later and is always compiled in. The LGPL asks that a person can replace that library in the app they received | Three ways: keep it and meet the LGPL (ship its notice, and keep the app's source or its object files available so it can be relinked; simple while the repo is public); replace `libgit2` with a Rust library under MIT or Apache-2.0, as a time-boxed card, since the app uses only status, stage, commit, discard and compare; or call the person's own `git`, which breaks "works without Git installed". Recommended: the first now, and the second as a card before beta. This is a legal question; have someone who knows licences confirm it |
| O13 | **Four licences in use that are not on the approved list:** Unicode-3.0 (Unicode tables), Zlib, BlueOak-1.0.0 (a build tool, not shipped), OFL-1.1 (the two fonts) | All four are permissive. Approve them; the fonts' licence text must ship with the app. Phase 2 adds a CI check so that a new licence cannot arrive unnoticed |
| O3 | **Signing.** Apple Developer account (notarisation) and a Windows code-signing certificate | Start both now; they take days and block Phase 9 |
| O10 | **App identity.** The window uses `com.aakaario.desktop`; the core's data folder uses a different name. The identifier fixes the data folder, the keychain entries and the update channel, so it is costly to change after the first tester | Done in Phase 1: one identity, `com.aakaario.desktop`, in the window and the core. Still open: the icon is a placeholder |
| O11 | **CI cannot run.** GitHub refuses to start jobs on this repo: a payment failed or the spending limit is too low | Done: CI has run since 2026-12-27, four jobs |
| O4 | **Mac and Windows test machines.** This machine covers Linux only, and every Phase 0 result is Linux-only | Phase 2 builds and tests macOS and Windows in CI. That does not replace a real computer: the terminal, the file watcher, the trash, quitting and both web engines have never run on either. Needed now |
| O5 | **Backend hosting.** Full-stack apps can't ship until Site Host runs containers and provisions a database | Separate cloud project; decide whether beta is "sites and front-end apps" only |
| O6 | **Linux webview.** WebKitGTK is the weakest target (and has known Wayland + NVIDIA rendering bugs) | Phase 0 spikes run on it first; we find out in week one |
| O7 | **Two generators.** The web Python pipeline and the desktop harness will drift | After beta, run the same harness headless in cloud workers for the web builder and for unattended maintenance fixes. This is also step 2 of the system-design priority list |
| O8 | **Scope.** This is a large product | The cut line for a private alpha is Phases 0–5: build, preview, ship. Everything after is additive |
