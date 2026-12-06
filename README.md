<p align="center">
  <img src="https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=000" alt="Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178c6?logo=typescript&logoColor=fff" alt="TypeScript">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="MIT License">
</p>

<p align="center"><img src="./static/favicon.svg" width="72" alt="Rook logo"></p>
<h1 align="center">Rook</h1>
<p align="center"><strong>A coding agent that remembers.</strong></p>
<p align="center">
  <a href="https://taucode.saikatd.cc/">Website</a> · <a href="#quickstart">Quickstart</a> · <a href="#dashboard">Dashboard</a> · <a href="#sandboxing">Sandboxing</a> · <a href="#evals">Evals</a> · <a href="#commands">Commands</a> · <a href="#architecture">Architecture</a> · <a href="./docs/adr/">ADRs</a>
</p>

---

Rook reads, writes and edits files and runs shell commands like any coding agent — but it keeps **persistent, project-scoped memory** (facts, episode summaries, learned skills) across sessions. Session ten starts where session nine ended.

Inspired by [pi-code](https://github.com/badlogic/pi-mono) (the coding-agent tool layer) and [waku-agent](https://github.com/ShenSeanChen/waku-agent) (the memory/eval/harness pillars).

<p align="center">
  <img src="./docs/images/landing-page.png" alt="rook landing page" width="900">
</p>

## Highlights

| | |
|---|---|
| 🧠 **Memory that lasts** | Three kinds of memory — Facts, Episodes and Skills — stored per project in SQLite with FTS5. A Retrieval Gate decides *per turn* whether to query memory at all, so irrelevant facts never pollute context. |
| 🔀 **Provider-agnostic** | Log in to OpenAI via browser OAuth (ChatGPT/Codex subscription) or paste an Anthropic API key. Swap models mid-session with `/model`. |
| 🖥️ **Local-first** | No hosted service. The agent, memory and live dashboard all run on your machine. Every write, edit and shell command goes through a permission gate. |
| 🏰 **Sandboxed tools** | File and shell tools run in a [Sandcastle](https://www.aihero.dev/sandcastle/getting-started) sandbox. It is native and free on macOS and Linux, Docker anywhere, or a cloud sandbox such as Daytona on your own account. Each session's changes land on their own git branch for you to review. |
| 📊 **Live dashboard** | A minimal local web UI at `localhost:7777` with light and dark themes shows sessions, memory, tool calls, the graph workflow, traces and cost tracking in real time. |
| 🧪 **Eval suite** | Repeated, isolated trials graded on outcomes (files on disk, tests passing, facts stored) plus an LLM judge. Reports pass@k, pass^k, cost, latency, steps and tool error rate. A release gate checks regression pass^k. |
| 📝 **Tracing & cost tracking** | Every turn writes JSONL traces (`.rook/traces/`) and an append-only cost ledger (`.rook/usage.jsonl`) so you can see exactly what the agent did and what it cost. |

## Quickstart

### Prerequisites

- [Bun](https://bun.sh) (≥ 1.1). Rook runs on Bun even when you install it with npm.
- Git
- An OpenAI account (ChatGPT/Codex subscription) **or** an Anthropic API key
- Optional, for sandboxed tools: nothing extra on macOS; `bubblewrap` on Linux; [Docker](https://www.docker.com/) on Windows; or a cloud sandbox account (see [Sandboxing](#sandboxing))

### 1. Install Bun

Skip if `bun --version` already works.

```bash
# macOS / Linux
curl -fsSL https://bun.sh/install | bash

# Windows
powershell -c "irm bun.sh/install.ps1 | iex"
```

### 2. Install Rook

```bash
bun add -g rook-code
# or, with npm (Bun must still be installed):
npm install -g rook-code
```

This puts the `rook` command on your PATH. To try it without installing, run `npx rook-code` (it runs the `rook` command; Bun must still be installed). To work on Rook itself, see [From source](#from-source).

### 3. Connect a provider

```bash
rook auth
```

**OpenAI** opens a browser OAuth login against your ChatGPT/Codex account — no API key needed. **Claude** asks you to paste an API key from [console.anthropic.com](https://console.anthropic.com).

Alternatively, set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in your environment or in a `.env` file in your project. OAuth credentials are stored at `~/.rook/auth.json`, outside any project.

### 4. Start Rook in your project

```bash
cd path/to/your-project
Rook
```

This launches:
- A **CLI chat loop** in the terminal
- A **live dashboard** at [localhost:7777](http://localhost:7777) showing reasoning, memory, tool calls and the graph workflow

On first run, Rook prompts the provider picker automatically if you haven't logged in yet. Rook keeps its memory for the project in `.rook/` inside that folder, so add `.rook/` to the project's `.gitignore`.

On macOS and Linux, tools run in a native sandbox automatically. On Windows, or to pick a different sandbox, see [Sandboxing](#sandboxing):

```bash
rook sandbox build          # once: builds the Docker image
ROOK_SANDBOX=docker Rook
```

### From source

To work on Rook itself:

```bash
git clone https://github.com/Saikat-D023/tau-code.git
cd tau-code
bun install
bun start          # same as `rook`, run from the repo
```

The contributor scripts (evals, tests, lint) are listed under [Commands](#commands).

## Dashboard

`rook` serves a local dashboard at [localhost:7777](http://localhost:7777). It is plain HTML, CSS and JS (no build step) in [`static/`](./static/), with a Hono server behind it in `src/gateway/dashboard/`. It follows your OS theme, and the toggle in the sidebar footer overrides it and remembers your choice.

| Light | Dark |
|---|---|
| <img src="./docs/images/dashboard-light.png" alt="rook dashboard, light theme"> | <img src="./docs/images/dashboard-dark.png" alt="rook dashboard, dark theme"> |

The chat dock on the right talks to the same agent as the terminal, streams reasoning and tool calls as they happen, and asks for approval before gated actions.

| Tab | What it shows |
|-----|---------------|
| **Overview** | Sessions-per-day chart, agent status, Retrieval Gate hit rate, stat cards for sessions, facts and episodes, the session branch timeline, recent Permission Gate operations, per-provider usage and recent episodes |
| **Gateway** | Unified inbox across cli, web, telegram and voice (placeholder data for now) |
| **Loop** | Every traced turn: gate decision, act/observe steps, tokens, cost and reply |
| **Graph** | Triage graph topology (placeholder until graph workflows are fully wired up) |
| **Memory** | Semantic facts, episodic summaries and procedural skills, with a Semantic / Episodic / Procedural switch |
| **Tools** | The registered tool list and connected MCP servers |
| **Database** | Table list and a read-only SQL console over `state.db` (writes are rejected) |
| **Ops** | Release gate verdict, eval history and slowest turns |
| **Settings** | Model configuration and feature flags (not yet wired to the backend) |

The dashboard uses Inter for text and JetBrains Mono for data such as numbers, IDs, timestamps and code.

## Sandboxing

Rook runs its file and shell tools (`read_file`, `write_file`, `edit_file`, `bash`) inside a sandbox through [Sandcastle](https://www.aihero.dev/sandcastle/getting-started). The agent loop, memory and dashboard stay on your machine. Only the tool calls cross into the sandbox. The permission gate still asks before every write, edit and command.

Set `ROOK_SANDBOX` to choose where tools run:

| `ROOK_SANDBOX` | Where tools run | Cost | Setup |
|---|---|---|---|
| unset / `auto` (default) | The native sandbox: `seatbelt` on macOS, `bwrap` on Linux. Otherwise it falls back to local and prints why. | Free | macOS 14+: none. Linux/WSL2: install `bubblewrap` |
| `docker` / `podman` | A local container built from [`.sandcastle/Dockerfile`](./.sandcastle/Dockerfile) (Node 22, Bun, git), shipped with Rook | Free | `rook sandbox build` (or `rook sandbox build podman`), once |
| `daytona` | A [Daytona](https://www.daytona.io/) cloud sandbox | Your Daytona account | `bun add -g @daytona/sdk@0`, set `DAYTONA_API_KEY` |
| `e2b` · `modal` · `vercel` · `sprites` | Other Sandcastle cloud providers | Your account with that provider | `bun add -g e2b@2` / `modal@0` / `@vercel/sandbox@5` / `@fly/sprites@0`, plus that provider's key |
| `local` | Directly on your machine, no sandbox | Free | None |

```bash
# Windows: there is no native sandbox, so use Docker
rook sandbox build
ROOK_SANDBOX=docker Rook

# Cloud, on your own Daytona account
bun add -g @daytona/sdk@0   # next to the global Rook install (`bun add @daytona/sdk@0` from source)
DAYTONA_API_KEY=... ROOK_SANDBOX=daytona Rook
```

Install cloud SDKs next to Rook: `bun add -g` (or `npm install -g`) for a global install, `bun add` in a clone. The version pins matter: Rook's Sandcastle 0.19 supports these major versions only (`@daytona/sdk` 2.x, for example, fails with a "moved Daytona.create" error).

**Your changes land on a branch.** Rook starts the sandbox before your first prompt, and the startup line says where tools will run. A sandboxed session works in a git worktree on the branch `rook/<session-id>`, and your working copy is not edited. When the session ends (`exit`, Ctrl+C, or a crash), Rook commits the work to that branch and tells you how to review it:

```bash
git diff HEAD...rook/<session-id>
git merge rook/<session-id>
```

This means sandboxing needs the project to be a git repository with at least one commit. In auto mode, a folder without one, or a sandbox that can't start, runs locally, and the startup line says so. If you name a provider explicitly (`ROOK_SANDBOX=docker`), Rook never silently falls back: it refuses to start and tells you why.

**The sandbox sees your last commit.** The worktree is checked out from `HEAD`. Uncommitted edits and ignored files (`.env`, `node_modules`) are not visible inside it, and the startup line warns when your working copy is dirty. Commit first if the agent needs your latest changes. If it needs dependencies, it can run `bun install` inside the sandbox.

Native sandboxes protect against accidents and prompt injection, not against kernel exploits. See [ADR 0004](./docs/adr/0004-sandboxed-execution-with-sandcastle.md) for the trade-offs.

## Website

The landing page is live at [taucode.saikatd.cc](https://taucode.saikatd.cc/). It is a single static file at [`site/index.html`](./site/index.html), with its images in `site/assets/` and the Rook favicon. It has the same light and dark themes, with a toggle in the top bar. To preview it, open the file in a browser:

```bash
# Windows
start site\index.html

# macOS
open site/index.html

# Linux
xdg-open site/index.html
```

The dashboard also ships the Rook favicon, at `static/favicon.svg`.

## Commands

### CLI commands

| Command | Description |
|---------|-------------|
| `/model` | Interactive picker for models on your current provider |
| `/model <name>` | Set model directly (e.g. `/model gpt-4o`) |
| `/auth` | Log in to or switch provider without leaving the session |
| `exit` / `quit` | End the session (Ctrl+D also works) |

### Terminal commands

| Command | Description |
|---------|-------------|
| `rook` | Start the CLI and the dashboard on :7777, in the current folder |
| `rook auth` | Run the provider login flow |
| `rook sandbox build [docker\|podman]` | Build the sandbox image for `ROOK_SANDBOX=docker` or `podman` (once) |

### Scripts (from source)

| Script | Description |
|--------|-------------|
| `bun start` | Same as `rook`, run from the repo |
| `bun run auth` | Same as `rook auth` |
| `bun run sandbox:build` | Same as `rook sandbox build` |
| `bun test` · `bun run typecheck` · `bun run lint` | Unit tests, type check, lint |
| `bun run eval` | Run the eval suite (k trials per task) with code-based graders only |
| `bun run eval:judge` | Same, plus the LLM judge's task-completion score |
| `bun run eval:gate` | Release gate: fails unless regression pass^k ≥ `ROOK_EVAL_THRESHOLD`, bumps `.rook/version` on pass |
| `bun run trace` | Points you at JSONL traces in `.rook/traces/` |

### Agent tools

Tools the agent can invoke during a conversation:

| Tool | Permission | Description |
|------|-----------|-------------|
| `read_file` | ✅ Auto | Reads files in your project |
| `write_file` | ⚠️ Asks first | Creates or overwrites a file |
| `edit_file` | ⚠️ Asks first | Targeted in-place edits |
| `bash` | ⚠️ Asks first | Runs a shell command on your machine |
| `search_web` | ✅ Auto | Looks things up on the web |
| `manage_memory` | ⚠️ Asks first | Adds, updates or removes project facts |
| `create_skill` | ⚠️ Asks first | Saves a reusable procedure with trigger keywords |
| `update_soul` | ⚠️ Asks first | Edits `.rook/SOUL.md`, the project persona |

### Environment variables

| Variable | Description |
|----------|-------------|
| `OPENAI_API_KEY` | Optional OpenAI key (instead of OAuth login) |
| `ANTHROPIC_API_KEY` | Anthropic key for the Claude provider |
| `ROOK_GRAPH_WORKFLOWS=1` | Enable the Triage Graph — routes greetings to a quick reply, everything else to the full agent loop |
| `ROOK_SANDBOX` | Where tools run: `auto` (default), `local`, `seatbelt`, `bwrap`, `docker`, `podman`, `daytona`, `e2b`, `modal`, `vercel`, `sprites` |
| `ROOK_SANDBOX_IMAGE` | Image name for `docker`/`podman` (default: `rook-sandbox`, built by `rook sandbox build`) |
| `ROOK_GATE_MODEL` | Model for the retrieval gate (default: `gpt-4o-mini`) |
| `ROOK_JUDGE_MODEL` | Model for the LLM-as-judge eval |
| `ROOK_EVAL_THRESHOLD` | Minimum regression pass^k, in percent, for `eval:gate` (default 80) |
| `ROOK_EVAL_K` | Trials per task (default 3) |
| `ROOK_EVAL_TIMEOUT_MS` | Per-trial timeout (default 180000) |

## Memory system

Rook's memory is project-scoped, stored in `.rook/session.sqlite` using SQLite with FTS5 full-text search.

### Three kinds of memory

```
┌─────────────────────────────────────────────────────────┐
│                     Per project (.rook/)                  │
├──────────────┬──────────────────┬───────────────────────┤
│    Facts     │    Episodes      │       Skills          │
│  semantic    │  turn summaries  │  procedural memory    │
│  FTS5 search │  auto-generated  │  trigger keywords     │
│              │  consolidated    │  injected on match    │
└──────────────┴──────────────────┴───────────────────────┘
```

- **Facts** — Semantic memory. Stored per project, queried via FTS5 when the Retrieval Gate decides the current turn needs it. Irrelevant facts never enter the context.
- **Episodes** — After every turn, Rook writes a one-sentence summary. These consolidate over time, so the agent remembers what you did last week without keeping the full transcript.
- **Skills** — Procedural memory. Named instructions with trigger keywords, matched against your prompt and injected into context when relevant. The agent can write new skills itself via `create_skill`.

### Retrieval Gate

Not every turn needs memory. The Retrieval Gate (a cheap, fast model call) decides per-turn whether to query facts at all, and with what search query. Greetings, math and pleasantries are short-circuited by regex before the gate model even runs.

### Soul

`.rook/SOUL.md` is the project's standing persona and preferences, injected into every turn's system context. Edit it with the `update_soul` tool or directly.

## Architecture

```
src/
├── cli/                    # CLI entry point and auth flow
├── core/
│   ├── loop.ts             # Main agent loop (turn → LLM → tools → repeat)
│   ├── model-client.ts     # ModelClient interface
│   ├── tool-dispatcher.ts  # Routes tool calls to implementations
│   ├── permission-gate.ts  # Confirms before writes/edits/shell
│   ├── operations.ts       # Operations interface + LocalOperations
│   ├── sandbox/            # ROOK_SANDBOX selection + SandboxOperations (Sandcastle)
│   ├── rook-dir.ts          # .rook/ directory paths
│   ├── auth/               # Credential storage (~/.rook/auth.json)
│   ├── graph/              # Graph workflow engine + triage graph
│   ├── memory/             # Facts, episodes, skills, retrieval gate, consolidation
│   ├── ops/                # Tracing (JSONL), usage ledger, rate tables
│   ├── providers/          # OpenAI (OAuth + API key), Claude (API key)
│   ├── session/            # SQLite session store with branching turns
│   └── tools/              # Tool implementations (read, write, edit, bash, etc.)
├── evals/                  # Eval harness: tasks, trials, graders, judge, metrics, reports
└── gateway/
    ├── cli/                # Terminal chat loop
    ├── dashboard/          # Hono server for the local web dashboard
    └── telegram/           # Telegram gateway (skeleton)

static/                     # Dashboard UI (plain JS: app.js, api.js, tabs/, components/)
site/                       # Landing page (index.html, assets/, favicon.svg)
docs/                       # ADRs and README images
```

### Key design decisions

Each of these has a full ADR in [`docs/adr/`](./docs/adr/):

| ADR | Decision |
|-----|----------|
| [0001](./docs/adr/0001-local-only-execution.md) | *Superseded by 0004.* **Local-only execution, no sandbox.** Rejected sandboxing when the only option was a paid cloud dependency. |
| [0002](./docs/adr/0002-oauth-first-provider-auth.md) | **OAuth-first auth for OpenAI.** Browser login against your ChatGPT/Codex subscription, no API key required. |
| [0003](./docs/adr/0003-claude-api-key-not-oauth.md) | **Claude uses a real API key, not subscription OAuth.** Spoofing Claude Code's identity to use a Pro/Max subscription gets accounts banned. |
| [0004](./docs/adr/0004-sandboxed-execution-with-sandcastle.md) | **Sandboxed tools via Sandcastle.** Native sandboxes are free, cloud sandboxes are opt-in at the user's own cost, and each session works on a branch the user merges. |

### Project state

All project-specific state lives in `.rook/` (gitignored):

```
.rook/
├── session.sqlite      # Conversation history with branching turns
├── SOUL.md             # Project persona and preferences
├── traces/             # Per-day JSONL trace files
├── evals/              # One JSON report per eval run (shown in the dashboard Ops tab)
└── usage.jsonl         # Append-only cost ledger
```

User credentials live at `~/.rook/auth.json` (global, outside the repo).

## Evals

The eval harness follows Anthropic's [Demystifying evals for AI agents](https://www.anthropic.com/research/demystifying-evals-for-ai-agents). Each **task** in [`src/evals/tasks.ts`](./src/evals/tasks.ts) is run as **k trials** (default 3). Every trial is a separate process in a fresh temp folder seeded with fixture files. It has its own `.rook/` memory, so trials never touch your project or each other.

**Graders.** Code-based graders check the **outcome**: the file on disk has the right content, `bun test` passes on the fixed bug, the fact was stored in memory, a forbidden tool wasn't called. An optional LLM judge (`eval:judge`) adds one score, task completion (complete / partial / incomplete / unknown). The judge never decides pass/fail. A judge that can't answer is counted as `unknown` or an error, never as a low score.

**Suites.** *Regression* tasks are things Rook must keep doing, and they should sit near 100%. *Capability* tasks are harder ones to climb. Once a capability task saturates, it graduates to regression.

### Metrics

| Metric | What it measures |
|---|---|
| **pass@k** | Chance at least one of k trials succeeds (unbiased estimator `1 − C(n−c,k)/C(n,k)`) |
| **pass^k** | Chance all k trials succeed (`C(c,k)/C(n,k)`): consistency, which is what users feel |
| pass rate | Share of trials whose code checks all passed |
| judge task completion | Mean judge score (complete = 1, partial = 0.5, incomplete = 0), with unknown and error counts |
| latency p50 / p95 | Prompt to final reply, per trial |
| tokens · cost | Prompt/completion tokens and USD from `.rook/rates.json`; runs on models missing from the rate card are reported as *unpriced*, not $0 |
| steps · tool calls | Mean agent loop iterations and tool calls per trial |
| tool error rate | Share of tool calls that returned an error (failed command, denied, missing file) |
| iteration-limit rate | Share of trials that ran out of steps |
| harness errors | Trials that crashed or timed out, counted as failures and reported separately |

The **release gate** (`bun run eval:gate`) passes when the mean regression **pass^k** reaches `ROOK_EVAL_THRESHOLD` (default 80%). It requires every regression task to pass consistently, not just once.

```bash
bun run eval                                         # all tasks, k=3, code graders only
bun run eval:judge                                   # + LLM judge
bun run src/evals/run.ts --task edit-config --k 5    # one task, 5 trials
bun run src/evals/run.ts --kind capability --keep    # keep workdirs to inspect what the agent did
bun run src/evals/run.ts --sandbox docker            # run the trials' tools in a Sandcastle sandbox
```

Each run prints a per-task table and writes `.rook/evals/<timestamp>.json`, with every trial's transcript, check results and judge reason. The dashboard's **Ops** tab shows the run history. Read the transcripts before trusting a score: a failure should be the agent's fault, not the grader's.

## Contributing

See [CONTEXT.md](./CONTEXT.md) for the project's glossary and domain language. The ADRs in [`docs/adr/`](./docs/adr/) explain the reasoning behind bigger architectural calls — read them before proposing changes to auth, execution or memory.

## License

MIT
