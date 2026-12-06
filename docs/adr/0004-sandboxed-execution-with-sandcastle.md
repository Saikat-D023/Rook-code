# Sandboxed tool execution with Sandcastle

Status: accepted. Supersedes [0001](./0001-local-only-execution.md).

Rook's `read_file`/`write_file`/`edit_file`/`bash` tools now run inside a sandbox when one is available, through [Sandcastle](https://www.aihero.dev/sandcastle/getting-started) (`@ai-hero/sandcastle`). This is the "pluggable `Operations` backend" that 0001 left room for: `SandboxOperations` implements `Operations` on top of Sandcastle's `createSandbox()` + `exec()`. The agent loop, memory, Permission Gate and dashboard stay on the host. Only Operations cross into the sandbox.

0001 rejected sandboxing because the only option then was E2B, a second paid cloud dependency. Sandcastle changes that trade-off. It offers native sandboxes that cost nothing (`seatbelt` on macOS, `bubblewrap` on Linux/WSL2) and local containers (`docker`, `podman`). Cloud sandboxes (`daytona`, `e2b`, `modal`, `vercel`, `sprites`) are opt-in, configured with the user's own API key and billed to their own account. "Bring your own subscription" still holds.

## Decisions

- **`ROOK_SANDBOX` picks the backend.** It is unset or `auto` by default. Auto uses the native sandbox when one exists and otherwise falls back to local execution, printing the reason. Windows has no native sandbox, so it falls back unless the user sets `ROOK_SANDBOX=docker`. `local` opts out. Naming a provider makes it required: if that sandbox can't start, Rook refuses to start instead of silently running unsandboxed.
- **The sandbox starts before the first prompt.** The startup line reports what actually happened, including an auto-mode fallback and its reason. It never claims a sandbox that later turns out to be missing.
- **Each session works on its own branch.** Sandcastle runs the sandbox on a git worktree. A session works on `rook/<session-id>`, commits there when it ends, and the user reviews and merges that branch. The session ends on `exit`, Ctrl+C, SIGTERM or a crash. The commit skips the user's git hooks (`--no-verify`). While sandboxed, the user's working copy is not edited. Sandboxing therefore needs a git repository with at least one commit. In auto mode, a repo without one runs locally.
- **The Permission Gate stays.** The sandbox limits what a command can reach. The gate still decides whether it runs at all.
- **Evals can run sandboxed.** `bun run src/evals/run.ts --sandbox <provider>` runs trials the way users run Rook. The default stays local temp-dir trials, so runs are reproducible and free of sandbox overhead.

## Consequences

- The sandbox sees `HEAD`, not the working copy. Uncommitted edits and ignored files (`.env`, `node_modules`) are absent, and the startup line warns when the tree is dirty.
- The bash tool can only use what the sandbox provides. Native sandboxes use the host's tools. Docker uses the image built from `.sandcastle/Dockerfile` (Node 22, Bun, git). Cloud providers use their own default image unless configured.
- Native sandboxes protect against accidents and prompt injection, not kernel escapes. Sandcastle's docs say so, and so do ours.
- A Windows checkout has CRLF line endings on disk. When the host uses `core.autocrlf=true`, the session commit inside a Linux sandbox normalises them with `core.autocrlf=input`, so untouched files don't appear as changes.
- Sandcastle is pre-1.0 (pinned at 0.19.0), so upgrades need a deliberate check of `createSandbox`, `exec` and `close`.
