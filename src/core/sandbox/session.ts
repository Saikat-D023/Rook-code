/**
 * session.ts — Builds the Operations for one agent session from ROOK_SANDBOX (ADR 0004).
 */

import { LocalOperations, type Operations } from "../operations.ts";
import { chooseSandbox, CLOUD_PROVIDERS, type SandboxProviderName } from "./select.ts";
import { SandboxOperations, type SandboxHandle, type SandboxCloseResult } from "./operations.ts";

/** `changed: false` means the session committed nothing, so its branch was deleted. */
export type SessionCloseResult = SandboxCloseResult & { changed: boolean };

export interface SessionOperations {
    operations: Operations;
    sandbox: SandboxOperations | null;
    /** Starts the sandbox (if any) and returns one line for the CLI banner describing what actually happened. */
    start(): Promise<string>;
    /** Commits and closes the sandbox; null when tools ran locally. */
    close(): Promise<SessionCloseResult | null>;
}

const SETUP_HINTS: Partial<Record<SandboxProviderName, string>> = {
    docker: "build the image once with `rook sandbox build` (Docker must be running)",
    podman: "build the image once with `rook sandbox build podman`",
    daytona: "bun add @daytona/sdk@0 (SDK 1.x+ is not supported yet) and set DAYTONA_API_KEY",
    e2b: "bun add e2b@2 and set E2B_API_KEY",
    modal: "bun add modal@0 and set MODAL_TOKEN_ID / MODAL_TOKEN_SECRET",
    vercel: "bun add @vercel/sandbox@5 and set VERCEL_TOKEN / VERCEL_TEAM_ID / VERCEL_PROJECT_ID",
    sprites: "bun add @fly/sprites@0 and set SPRITES_TOKEN",
};

/** Image `rook sandbox build` creates from the packaged .sandcastle/Dockerfile; ROOK_SANDBOX_IMAGE overrides it. */
export const DEFAULT_SANDBOX_IMAGE = "rook-sandbox";

type ProviderFactory = Parameters<typeof import("@ai-hero/sandcastle").createSandbox>[0]["sandbox"];

/** Adds the provider's setup instructions to an error, wherever in setup it was raised. */
export function withSetupHint(name: SandboxProviderName, err: unknown): Error {
    const msg = err instanceof Error ? err.message : String(err);
    const setup = SETUP_HINTS[name];
    return new Error(setup ? `${msg.replace(/[.\s]+$/, "")}. To use ${name}: ${setup}.` : msg, { cause: err });
}

async function loadProvider(name: SandboxProviderName): Promise<ProviderFactory> {
    const image = process.env.ROOK_SANDBOX_IMAGE || DEFAULT_SANDBOX_IMAGE;
    try {
        switch (name) {
            case "seatbelt": return (await import("@ai-hero/sandcastle/sandboxes/seatbelt")).seatbelt();
            case "bwrap": return (await import("@ai-hero/sandcastle/sandboxes/bwrap")).bwrap();
            case "docker": return (await import("@ai-hero/sandcastle/sandboxes/docker")).docker({ imageName: image });
            case "podman": return (await import("@ai-hero/sandcastle/sandboxes/podman")).podman({ imageName: image });
            case "daytona": return (await import("@ai-hero/sandcastle/sandboxes/daytona")).daytona();
            case "e2b": return (await import("@ai-hero/sandcastle/sandboxes/e2b")).e2b();
            case "modal": return (await import("@ai-hero/sandcastle/sandboxes/modal")).modal();
            case "vercel": return (await import("@ai-hero/sandcastle/sandboxes/vercel")).vercel();
            case "sprites": return (await import("@ai-hero/sandcastle/sandboxes/sprites")).sprites();
        }
    } catch (err) {
        throw withSetupHint(name, err);
    }
}

function git(cwd: string, args: string[]): string | null {
    const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    return res.exitCode === 0 ? res.stdout.toString().trim() : null;
}

export function createSessionOperations(cwd: string, sessionId: string): SessionOperations {
    const local = new LocalOperations(cwd);
    const choice = chooseSandbox(process.env.ROOK_SANDBOX, process.platform, name => Bun.which(name) !== null);

    const localOnly = (reason: string | null): SessionOperations => ({
        operations: local,
        sandbox: null,
        start: async () => `Tools run locally, no sandbox${reason ? ` (${reason})` : ""}.`,
        close: async () => null,
    });
    if (choice.kind === "local") return localOnly(choice.reason);

    const { provider, explicit } = choice;
    const root = git(cwd, ["rev-parse", "--show-toplevel"]);
    if (!root) {
        if (explicit) throw new Error(`ROOK_SANDBOX=${provider} needs a git repository: sandboxed sessions work on a branch. Run \`git init\` first.`);
        return localOnly("not a git repository");
    }
    if (!git(root, ["rev-parse", "--verify", "-q", "HEAD"])) {
        if (explicit) throw new Error(`ROOK_SANDBOX=${provider} needs a repository with at least one commit: the session branch starts from HEAD.`);
        return localOnly("the repository has no commits yet");
    }

    const branch = `rook/${sessionId.replace(/[^A-Za-z0-9._-]/g, "-")}`;
    const sandbox = new SandboxOperations({
        branch,
        label: sessionId,
        prefix: git(cwd, ["rev-parse", "--show-prefix"])?.replace(/\/$/, "") || undefined,
        hostRoot: cwd,
        fallback: explicit ? null : local,
        // A Windows checkout has CRLF on disk; git inside a Linux sandbox would commit that as a change to every file it adds.
        commitGitConfig: git(root, ["config", "core.autocrlf"]) === "true" ? ["core.autocrlf=input"] : [],
        onWarn: msg => console.warn(`[sandbox] ${msg}`),
        create: async (): Promise<SandboxHandle> => {
            const head = git(root, ["rev-parse", "HEAD"]);
            try {
                const { createSandbox } = await import("@ai-hero/sandcastle");
                return await createSandbox({ branch, sandbox: await loadProvider(provider), cwd: root });
            } catch (err) {
                // Sandcastle may have created the branch before failing; drop it if nothing was committed to it.
                if (git(root, ["rev-parse", "-q", "--verify", branch]) === head) git(root, ["branch", "-D", branch]);
                throw withSetupHint(provider, err);
            }
        },
    });

    const cost = CLOUD_PROVIDERS.includes(provider) ? ", billed to your account" : "";
    const baseHead = git(root, ["rev-parse", "HEAD"]);
    return {
        close: async () => {
            const res = await sandbox.close();
            if (!res) return null;
            // Nothing committed: drop the empty branch instead of leaving one behind per session.
            const changed = res.preservedWorktreePath !== null || git(root, ["rev-parse", "-q", "--verify", res.branch]) !== baseHead;
            if (!changed) git(root, ["branch", "-D", res.branch]);
            return { ...res, changed };
        },
        operations: sandbox,
        sandbox,
        start: async () => {
            if ((await sandbox.start()) === "local") {
                return `Tools run locally, no sandbox (${provider} sandbox could not start: ${sandbox.fallbackReason}).`;
            }
            const dirty = git(root, ["status", "--porcelain"]);
            const note = dirty ? " Uncommitted changes in your working copy are not visible in the sandbox; commit them first if the agent needs them." : "";
            return `Tools run in a ${provider} sandbox${cost}, on branch ${branch} (review and merge it when you're done).${note}`;
        },
    };
}
