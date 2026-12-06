/**
 * operations.ts — Operations backed by a Sandcastle sandbox (ADR 0004).
 *
 * Every read/write/edit/bash runs inside the sandbox via its POSIX shell, on a git worktree
 * branch for this session. `start()` creates the sandbox up front so the CLI can report what
 * actually happened; `close()` commits the session's work to its branch and tears it down.
 */

import * as path from "node:path";
import type { Operations } from "../operations.ts";

/** The part of Sandcastle's `Sandbox` that rook uses. */
export interface SandboxHandle {
    readonly branch: string;
    readonly worktreePath: string;
    exec(command: string, options?: { stdin?: string }): Promise<{ stdout: string; stderr: string; exitCode: number }>;
    close(): Promise<{ preservedWorktreePath?: string }>;
}

export interface SandboxCloseResult {
    branch: string;
    /** Set when work could not be committed and Sandcastle kept the worktree so nothing is lost. */
    preservedWorktreePath: string | null;
}

export interface SandboxOperationsOptions {
    create: () => Promise<SandboxHandle>;
    branch: string;
    /** Used in the commit message. */
    label: string;
    /** Repo-relative POSIX path of the project dir when rook runs from a subdirectory. */
    prefix?: string;
    /** Absolute host path of the project dir, so absolute paths inside it work like they do locally. */
    hostRoot?: string;
    /** Auto mode only: where to run if the sandbox can't be created. Explicit providers have none. */
    fallback?: Operations | null;
    onWarn?: (message: string) => void;
    /** Extra `-c key=value` for the session commit, e.g. core.autocrlf=input when the host checks out CRLF. */
    commitGitConfig?: string[];
    /** How long close() lets in-flight commands finish before committing anyway (default 10s). */
    closeWaitMs?: number;
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export class SandboxOperations implements Operations {
    private target: Promise<SandboxHandle | Operations> | null = null;
    private sandbox: SandboxHandle | null = null;
    private inflight = new Set<Promise<unknown>>();
    private closing: Promise<SandboxCloseResult | null> | null = null;
    /** Why auto mode fell back to local, if it did. */
    public fallbackReason: string | null = null;

    constructor(private readonly opts: SandboxOperationsOptions) {}

    private resolve(): Promise<SandboxHandle | Operations> {
        this.target ??= this.opts.create().then(
            sb => (this.sandbox = sb),
            (err: unknown) => {
                const msg = err instanceof Error ? err.message : String(err);
                if (!this.opts.fallback) throw new Error(`Sandbox unavailable: ${msg}`, { cause: err });
                this.fallbackReason = msg;
                this.opts.onWarn?.(`Sandbox unavailable (${msg}); running tools locally without a sandbox.`);
                return this.opts.fallback;
            },
        );
        return this.target;
    }

    /** Creates the sandbox now. "local" means auto mode fell back; explicit providers throw instead. */
    public async start(): Promise<"sandbox" | "local"> {
        const t = await this.resolve();
        return "exec" in t ? "sandbox" : "local";
    }

    /** Repo-relative POSIX path inside the sandbox; rejects anything outside the project dir. */
    private sandboxPath(targetPath: string): string {
        const denied = () => new Error(`Access denied: Path ${targetPath} is outside the workspace directory.`);
        let rel = targetPath;
        if (this.opts.hostRoot && (path.isAbsolute(targetPath) || /^[a-zA-Z]:[\\/]/.test(targetPath))) {
            rel = path.relative(this.opts.hostRoot, targetPath);
            if (path.isAbsolute(rel)) throw denied();
        }
        rel = path.posix.normalize(rel.replace(/\\/g, "/"));
        if (path.posix.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel === ".." || rel.startsWith("../")) throw denied();
        return this.opts.prefix ? path.posix.join(this.opts.prefix, rel) : rel;
    }

    /** Runs in the sandbox, or returns the fallback Operations when auto mode fell back. */
    private async exec(command: string, stdin?: string) {
        if (this.closing) throw new Error("Sandbox session is closed.");
        const t = await this.resolve();
        if (!("exec" in t)) return t;
        const p = t.exec(command, stdin === undefined ? undefined : { stdin });
        this.inflight.add(p);
        try {
            return await p;
        } finally {
            this.inflight.delete(p);
        }
    }

    public async readFile(targetPath: string): Promise<string> {
        const p = this.sandboxPath(targetPath);
        const res = await this.exec(`cat -- ${q(p)}`);
        if (!("exitCode" in res)) return res.readFile(targetPath);
        if (res.exitCode !== 0) throw new Error(res.stderr.trim() || `cannot read ${targetPath}`);
        return res.stdout;
    }

    public async writeFile(targetPath: string, content: string): Promise<string> {
        const p = this.sandboxPath(targetPath);
        const res = await this.exec(`mkdir -p -- ${q(path.posix.dirname(p))} && cat > ${q(p)}`, content);
        if (!("exitCode" in res)) return res.writeFile(targetPath, content);
        if (res.exitCode !== 0) throw new Error(res.stderr.trim() || `cannot write ${targetPath}`);
        return `[Sandbox] Wrote to ${targetPath}`;
    }

    public async editFile(targetPath: string, find: string, replace: string): Promise<string> {
        const t = await this.resolve();
        if (!("exec" in t)) return t.editFile(targetPath, find, replace);
        const content = await this.readFile(targetPath);
        if (!content.includes(find)) throw new Error(`Text to replace was not found in ${targetPath}.`);
        await this.writeFile(targetPath, content.replace(find, () => replace));
        return `[Sandbox] Edited ${targetPath}`;
    }

    public async executeBash(command: string): Promise<string> {
        // Braces, not `cd && cmd`: a command like `a || b` must not run at the repo root when cd fails.
        const scoped = this.opts.prefix ? `cd -- ${q(this.opts.prefix)} && {\n${command}\n}` : command;
        const res = await this.exec(scoped);
        if (!("exitCode" in res)) return res.executeBash(command);
        let output = "";
        if (res.stdout) output += `stdout:\n${res.stdout}\n`;
        if (res.stderr) output += `stderr:\n${res.stderr}\n`;
        if (res.exitCode !== 0) return `[Sandbox Error] Command failed (exit ${res.exitCode}):\n${output}`;
        return output || `[Sandbox] Command executed successfully with no output.`;
    }

    /** Commits the session's work to its branch and tears the sandbox down. Idempotent; null if no sandbox ran. */
    public close(): Promise<SandboxCloseResult | null> {
        this.closing ??= this.doClose();
        return this.closing;
    }

    private async doClose(): Promise<SandboxCloseResult | null> {
        if (!this.target) return null;
        await this.target.catch(() => null);
        const sb = this.sandbox;
        if (!sb) return null;
        // Let running commands finish so the commit sees their writes, but never hang shutdown on one.
        await Promise.race([Promise.allSettled([...this.inflight]), Bun.sleep(this.opts.closeWaitMs ?? 10_000)]);

        // safe.directory: bind-mounted worktrees are owned by the host user, which git in the container rejects.
        // --no-verify: the user's hooks are for their own commits, not for snapshotting an agent session.
        const cfg = ["safe.directory=*", ...(this.opts.commitGitConfig ?? [])].map(c => `-c ${q(c)}`).join(" ");
        const commit = await sb.exec(
            `git ${cfg} add -A && (git ${cfg} diff --cached --quiet || git ${cfg} -c user.name=rook -c user.email=rook@localhost ` +
            `commit --no-verify -q -m ${q(`rook session ${this.opts.label}`)})`,
        );
        if (commit.exitCode !== 0) this.opts.onWarn?.(`Could not commit the session to ${sb.branch}: ${commit.stderr.trim() || `exit ${commit.exitCode}`}`);
        const closed = await sb.close();
        return { branch: sb.branch, preservedWorktreePath: closed.preservedWorktreePath ?? null };
    }
}
