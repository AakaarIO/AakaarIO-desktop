# AakaarIO Desktop — AI layer

**Status:** plan v1, 2026-12-25. Extends [Architecture](ARCHITECTURE.md) sections 6–8 and replaces
them where they differ.
**Links:** → [Roadmap](ROADMAP.md) · [Phase 0 cards](tasks/phase-0.md) (P0-8 tested this plan: [Spike notes](SPIKES.md)) · [Worker prompt](WORKER_PROMPT.md)

## 1. The calls

| # | Decision | Why |
|---|---|---|
| A1 | **The agent engine is DeepSeek Harness (`dsh`), run as a sidecar behind ACP.** We do not write our own loop first | MIT, multi-provider, has subagents, tasks, skills on demand, MCP, durable sessions, an ACP mode. Months of work we skip |
| A2 | **Everything that makes it our product stays in the Rust core:** flows, gates, approvals, checkpoints, the event log, brain, skills selection, preview, deploy | `dsh` is a developer preview with announced breaking changes and no security audit. The seam (ACP + MCP) lets us pin it, harden it, or replace it |
| A3 | **Host tools reach the engine as an MCP server** run by the core | Tools are written once in Rust and work with any engine that speaks MCP |
| A4 | **Planning follows the Antigravity pattern, built by us:** plan → approve → execute → verify, with three artifacts | The Antigravity app is closed; its SDK is an alpha binary tied to Google's agent. The pattern is what is good, and it matches Bolt's stage gates |
| A5 | **Work is tasks inside flows.** A small flow engine in the core: deterministic outside, agentic inside each step | LangGraph's ideas (state graph, checkpoint per node, pause for a human, resume) without a Python runtime on the customer's machine |
| A6 | **Skills are folders, selected per task** by segment and category, loaded on demand. The engine takes skill folders per process, not per session (measured), so the core builds one folder of the chosen skills and starts one engine process for the session (A11) | Hundreds of skills must cost almost nothing in context |
| A7 | **The gateway forwards each vendor's own protocol** and swaps in our keys | Keeps every vendor's caching, thinking and tool features. Replaces decision D10 |
| A8 | **One model per session; cheaper models work as subagents or separate flow steps** | Caches are per model. Switching mid-session throws the cache away |
| A9 | **Every cost or quality technique must win on our eval set before it ships** | "Cheaper per request" often costs more per finished task |
| A10 | **No credential enters the sandbox.** The engine talks to a model proxy inside the core and holds only a placeholder; the core adds the real token (gateway, the user's own key, or none for a local server) | Added after Phase 0: a command the user approves with full access can read the engine's environment. It also makes the proxy the only way out, so "contacts no other host" is enforced, not just tested |
| A11 | **One engine process per session, one session at a time by default** | Added after Phase 0: skills and profile are fixed per process; a process costs about 0.7 s to start and 194–228 MB |

## 2. Engine: `dsh` behind a seam

```
UI ⇄ core ── flow engine ── ACP ──▶ dsh (Node sidecar, inside our sandbox, profile "aakaar")
        │         ▲                    │ models ─▶ AakaarIO gateway · local server · own key
        │         └── MCP ◀────────────┘ host tools: preview, diagnostics, brain, plan, deploy, design
        └─ owns: event log · approvals · checkpoints · gates · skills resolver · brain
```

**What `dsh` gives us:** the model loop, file and shell tools, subagents and teams, task tracking,
on-demand skills, MCP client, provider adapters (Anthropic, OpenAI, DeepSeek and any
OpenAI-compatible endpoint), durable sessions, a headless mode and an ACP mode.

**How we run it**

- Started and stopped by the core's process supervisor, through `Sandbox::spawn`. Our sandbox
  is the outer one: the project is the only writable place and the core's proxy the only
  reachable address. The engine's own sandbox is a second layer, not the one we trust
  (measured: its shell can reach any host and read any file the engine can see).
- Uses the Node runtime the app already downloads for projects (D7). One process per session
  (A11), started when the session opens (0.7 s to the first reply, measured) and stopped after
  five idle minutes.
- **A trimmed build.** The full install is 822 MB; the packages it actually loads are 185 MB
  and 52 MB to download with Node. A build step produces the trimmed engine from the lockfile,
  and the same tests run against it.
- Its own home folder per app install; one profile, `aakaar`, checked into this repo as config.
  The spike's profile is a list of things switched off on top of the shipped one, so a new
  engine version can add an uploader we have not switched off. The network sandbox is the
  guarantee; the traffic test in CI is the alarm. If the engine accepts a profile written as
  a list of what is *on*, we use that.
- Pinned to an exact version and lockfile (the spike used `0.3.0-rc.4`, a release candidate).
  Upgrades are a task card with the eval set and the traffic test as the gate.
- The core is the ACP client: session updates become rows in our event log; permission
  requests go to our permission rules and UI. A request carries only the call's id, so the
  core looks the command up in the tool call before it.
- **File changes never pass through ACP** (measured). Checkpoints therefore snapshot the disk:
  before each turn and after each finished tool call. Unsaved editor text is saved before a
  turn starts.
- **Host tools** reach the engine over MCP on stdin/stdout, the path the spike tested: the
  engine starts a small bridge (a subcommand of our own binary) that connects to the core.
  MCP over HTTP is untested and not needed.

**Hardening, required before any customer build**

| Default in `dsh` | What we do |
|---|---|
| The session log, with the user's prompts, goes to DeepSeek with every request to its API. It is separate from telemetry and still went with telemetry off (measured). A lasting user id and the plugin list go too | All off in our profile, and DeepSeek's own adapters are not loaded. Measured: with our profile the engine contacted nothing but our endpoint. A test captures the engine's traffic and fails on any other host |
| Web fetch can reach loopback and private addresses without asking | Disabled or routed through our permission rules |
| Web UI, plugin manager, plugin discovery | Not in our profile |
| Approvals handled by its UI | Ours, over ACP |
| Credentials in its own file or environment | A placeholder only. The core's model proxy adds the real token (A10); nothing long-lived on disk outside the OS keychain |
| Its shell can use the network freely | Our sandbox: no route to anything but the core's proxy |

**Exit plan.** P0-8's verdict was "adopt, with conditions"; the conditions are the points
above. If a later upgrade shows `dsh` is not workable, the seam stays
and the engine changes: another ACP agent, or the small Rust loop described in the first
version of this plan. Tests use a `ScriptedEngine` that speaks ACP, so nothing above the seam
depends on `dsh`.

## 3. Planning

Three modes, three files. The files live in `.aakaar/tasks/<task-id>/` and are plain Markdown,
in Git, readable by the customer.

| Mode | The agent does | Artifact |
|---|---|---|
| **Plan** | Reads the brain and the code, asks questions, writes the plan. Read-only tools | `plan.md`: goal, what changes (by part of the app), what the user must decide, how it will be verified, confidence and why |
| **Execute** | Works through the checklist. Returns to Plan if the plan turns out wrong | `tasks.md`: checklist with states (to do, in progress, done, blocked), updated as work proceeds |
| **Verify** | Runs the gate checks, opens the preview, collects evidence | `walkthrough.md`: what changed, check results, screenshots, what was not verified |

- **Approval:** the plan is shown as a document the user can comment on and approve. Nothing is
  written to the project before approval. Small requests skip Plan (section 4, `quick-edit`).
- **Confidence** is a required field with reasons (unverified assumptions, unclear
  requirements, irreversible steps). Low confidence turns into questions, not into work.
- The walkthrough is Bolt's delivery report: the same honesty rules apply.
- Host tools `plan_submit`, `task_update` and `walkthrough_submit` write these files, so the UI
  can render them live and the flow engine can gate on them.
- **We write our own prompts.** Published Antigravity prompts are Google's text; workers may
  read analyses of the pattern, not copy prompt text.

## 4. Tasks and flows

A **flow** is a small graph kept in a file. A **task** is one run of a flow, with its state in
SQLite so it survives restarts and can be rewound.

| Node type | What it is |
|---|---|
| `agent` | One engine session with a contract: goal, inputs, allowed tools, skills, model role, effort, output schema |
| `check` | Deterministic work in the core: install, typecheck, lint, test, build, boot preview, secret scan |
| `human` | Pause for approval or an answer |
| `parallel` | Run branches at once (frontend ‖ backend), each on its own Git worktree when they write |
| `route` | Choose the next node from state, by rule first, by a `fast` model call only when rules can't decide |

Rules of the engine: a checkpoint after every node; bounded retries; a failed `check` returns
its evidence to the responsible `agent` node (Bolt's responsibility routing); `human` nodes
never time out into approval; "not run" is never a pass.

First flows:

```
quick-edit      : agent(edit) → check(fast) → done
build-site      : agent(intake) → agent(plan) → human(approve plan)
                  → parallel[ agent(frontend), agent(content) ] → check(gate)
                  → agent(verify + walkthrough) → human(review) → done
build-app       : as build-site, plus blueprint, backend ‖ frontend, integration
ship            : check(gate) → deploy(preview) → check(health) → human(approve) → deploy(prod)
fix-finding     : agent(reproduce) → agent(fix) → check(gate + finding's rule) → ship
```

Each `agent` node is a fresh session. That keeps contexts small, lets each node use the right
model without breaking another node's cache, and makes the handoff contract explicit
(`AgentHandoff` in, `StageSubmission` out, as in `API-Server/PIPELINE.md` in the website repo). Inside a node
the agent is free to use the engine's subagents for reading-heavy side work.

Flows ship in packs from the catalog and can be overridden per project in `.aakaar/flows/`.

## 5. Skills

A skill is a folder: `SKILL.md` (name, one-line description, segment, category, version,
when to use it) plus references, assets, scripts and, optionally, a starter and its own checks.

| Axis | Examples |
|---|---|
| **Segment** (who it is for) | restaurant, clinic, shop, coaching, real estate, SaaS, portfolio, agency |
| **Category** (kind of work) | website, web app, design, content, SEO, deploy, maintain |
| **Task** (one job) | "menu page with online ordering", "booking form with WhatsApp follow-up", "product grid with filters" |

- **Selection.** The intake step fixes segment and category. The skills resolver then filters by
  those and ranks by search over descriptions (text match plus embeddings where available). The
  chosen set is written into the session before it starts and does not change during it, so
  the prompt prefix stays cacheable.
- **Loading.** Only names and descriptions sit in context; the engine loads a skill's body when
  the model asks for it.
- **Sources.** Our first skills are what we already have in the website repo: `design-guide.md` niches,
  `backend-standards.md`, the Apple and xAI design systems, the 50 templates, `design-kit/`.
- **Quality.** A skill is accepted with at least three eval prompts and a check that would fail
  without it. Skills are versioned; a project pins the versions it was built with.
- **Framework knowledge** ships as version-pinned doc skills (for example "Next.js 16"), because
  models' training is older than the frameworks we generate for.

## 6. Models and gateway

**Roles** (unchanged idea, new owner: the role map is gateway config, mirrored into the engine's
profile by the core):

| Role | Used for | Starting choice, to be confirmed by evals |
|---|---|---|
| `planner`, `coder` | Plan, build, fix | Claude Opus 5.6 (`claude-opus-5-6`), effort set per node. Needs 30-day data retention on our Anthropic account |
| `worker` | Subagents that read, search, summarise | Claude Sonnet 5.6 or Haiku 5.5 |
| `fast` | Classify, route, titles, compaction summaries | Claude Haiku 5.5 |
| `indic` | Intake conversation, copy and translation in Indian languages | Sarvam-105B (128K context, OpenAI-compatible, tool calling) |
| `critic` | Looks at preview screenshots against the design checklist | A vision model |
| `embed` | Search over skills, notes, sources | Local when available, else cloud |

OpenAI and Gemini models are candidates for every role and the failover when a vendor is
down; the eval set decides, per role, not opinion. Sarvam is not assumed to be a coder until
it passes the same evals.

**Gateway.** One thin, stateless route per vendor protocol:

```
/api/v1/gateway/anthropic/…   → Anthropic Messages API
/api/v1/gateway/openai/…      → OpenAI
/api/v1/gateway/google/…      → Gemini
/api/v1/gateway/sarvam/…      → Sarvam (OpenAI-compatible)
```

The engine's OpenAI adapter speaks the Responses format (`/v1/responses`), so the OpenAI route
must pass that through, not only chat completions (measured in P0-8).

It authenticates the desktop token, replaces it with our vendor key, applies guardrails and
rate limits, streams bytes through unchanged, reads the vendor's usage numbers (including
cache reads and writes) and settles credits in ACE. Vendor keys never leave the server.
Refusals and vendor errors pass through with a clear reason so the engine can stop or fall back.

**Routing rules**

1. A session keeps one model from start to end.
2. A cheaper model is a different node or a subagent, never a mid-session switch.
3. Try "strong model, lower effort" before "cheaper model"; compare cost per finished task.
4. Escalation is driven by the gate: a node that fails its checks twice on a cheaper role
   reruns on the stronger one. The gate is what makes this safe.

## 7. Cost and quality: what we use

Ordered by expected value. The first five are free wins and go in from the start.

| # | Technique | What we do | Phase |
|---|---|---|---|
| 1 | **Prompt caching** | Fixed order: tools → system → skills index → brain core → conversation. No dates, ids or per-user text in the prefix; deterministic serialisation; fixed tool list per session. A test asserts cache reads on the second turn for every vendor route | 3 |
| 2 | **Don't generate what code can do** | Starters and templates instead of scaffolding by model; the deterministic API and schema planners we already have; formatters and codemods | 2–3 |
| 3 | **Small context** | Repo map instead of file dumps; skills and tools loaded on demand; large tool output saved to a file with a short summary in context; stale tool results cleared; compaction by the `fast` role | 3 |
| 4 | **Edits as patches** | Search-and-replace edits, never whole-file rewrites; short final answers | 3 |
| 5 | **Structured output** | Vendor-native JSON schema output for contracts (blueprint, handoffs, decisions) instead of "parse and re-prompt" | 3 |
| 6 | **Subagents for reading** | Exploration happens in a `worker` session that returns a summary | 3 |
| 7 | **Effort per node** | Low for simple edits, higher for planning and hard fixes; pinned per node, not varied per turn | 6 |
| 8 | **Gate-driven escalation** | Section 6, rule 4 | 6 |
| 9 | **Retrieval** | Section 8 | 6 |
| 10 | **Visual critic** | Screenshot → `critic` role → findings against `design-kit/07-QUALITY-CHECKLIST.md` → fixes | 7 |
| 11 | **Batch processing** | Cloud jobs that nobody is waiting for (SEO audits, maintenance scans, eval runs, nightly summaries) at batch prices | cloud |
| 12 | **Exact-match cache** | For deterministic sub-calls only (classification of the same input), as `intent_classifier` does today | 6 |
| 13 | **Code-composed tool calls** | Where the model supports it, let it script several tool calls and return only the result (`dsh` has a preset for this) | 8, after eval |
| 14 | **Constrained output for local models** | Grammar or schema-constrained decoding so small local models produce valid tool calls | 8 |

## 8. Retrieval

| Corpus | Method |
|---|---|
| **Code** | Agentic search: grep, glob, repo map, language-server lookups. No embedding index of code; for code it is slower to keep fresh and less precise |
| **Skills catalog** | Metadata filter, then hybrid search (text + embeddings) over descriptions |
| **Brain notes and session summaries** | Full-text first; embeddings when a model is available |
| **User sources** (documents, PDFs, brand files, product lists) | Chunk with a short "where this comes from" header on each chunk, hybrid search, optional reranker, and the answer cites the file |
| **Past successful tasks** | Retrieve the plan and walkthrough of similar finished tasks as examples for the planner |

Embeddings and reranking are optional layers over full-text search, never a requirement to run.

## 9. Learning loop

"Training" starts as measurement and ends, much later, as fine-tuning.

1. **Signals** (from the event log, with consent): gate pass or fail per node, plan approved or
   sent back, diff accepted or rewound, edits the user made right after the agent, deploy
   healthy or rolled back, credits per finished task.
2. **Eval set.** Fixed prompts per segment and category, run headless; the gate, the checks in
   each skill and the visual critic produce the score. Runs before any change to prompts,
   skills, flows, models or the engine version.
3. **Prompt and skill optimisation.** Iterate prompts and skills against the eval set with a
   held-out split, one change at a time, keep or revert.
4. **Examples from history** (section 8, last row). Cheap, and improves with use.
5. **Routing from data.** Per task type, keep success and cost per role and model; move the
   default when the numbers say so.
6. **Fine-tuning and distillation**, only when volume justifies it and only on consented,
   redacted data: first the small jobs (router, intent, edit-apply), then a domain coder on
   accepted diffs, possibly on an open-weights model.

## 10. What we are not doing

| Not doing | Because |
|---|---|
| Embedding LangGraph or another Python agent framework in the app | A second runtime on customer machines for something a few hundred lines of Rust state machine does. LangGraph remains an option for cloud-only Python jobs |
| The Antigravity SDK | Alpha, ships a binary, bound to Google's agent. We use the pattern |
| An embedding index over code, or a knowledge graph | Agentic search plus a repo map does better for code at this scale |
| A semantic (similar-prompt) cache for generation | Wrong answers that look right. Exact-match only |
| Fine-tuning now | No data yet; evals first |
| Our own loop first | A1. It stays the fallback |

## 11. What the P0-8 spike answered

Evidence is in [Spike notes](SPIKES.md), "Engine". Tested with a stand-in model on Linux.

| # | Question | Answer |
|---|---|---|
| 1 | Headless ACP from a managed Node, own home, no system Node? | Yes |
| 2 | MCP servers from the session, a host tool end to end? | Yes, over stdin/stdout |
| 3 | Permission requests over ACP, can the host deny? | Yes, but only for access beyond the project |
| 4 | Do file writes go through the client? | No, through its own file layer |
| 5 | Every adapter at our address with our token? | Yes |
| 6 | Cache read on turn two? | **Not run: no model key.** The requests are built for it |
| 7 | What does it send on its own, can it be stopped? | A lot by default; nothing with our profile |
| 8 | Start, memory, size | 0.7 s, 194–228 MB, 52 MB to download when trimmed |
| 9 | Skills per session? | Per process or project, not per session |

**Still open, for the first Phase 3 cards:** question 6 with a real key for each vendor; a
start from a cold disk; whether the engine can ask before every change (for Ask mode);
whether a profile can list what is on instead of what is off; real models end to end.
