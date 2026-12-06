/**
 * graders.ts — Code-based graders. Deterministic; inspect the transcript and the trial's workdir.
 */

import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Check } from "./tasks.ts";

export interface TranscriptToolCall {
    tool: string;
    args: unknown;
    output: string;
}

export interface Transcript {
    reply: string;
    toolCalls: TranscriptToolCall[];
}

export interface CheckResult {
    check: string;
    pass: boolean;
    detail: string;
}

/** Matches the failure outputs of tool-dispatcher.ts, operations.ts, sandbox/operations.ts and src/core/tools/*. */
export function isToolError(output: string): boolean {
    return /^(error\b|denied by user|\[(local|sandbox) error\]|search (failed|error)\b)/i.test(output.trim());
}

function readWorkFile(workdir: string, rel: string): string | null {
    const p = path.join(workdir, rel);
    return fs.existsSync(p) ? fs.readFileSync(p, "utf-8") : null;
}

function readFacts(workdir: string): string[] {
    const dbPath = path.join(workdir, ".rook", "state.db");
    if (!fs.existsSync(dbPath)) return [];
    const db = new Database(dbPath, { readonly: true });
    try {
        return db.query<{ content: string }, []>("SELECT content FROM facts").all().map(r => r.content);
    } catch {
        return [];
    } finally {
        db.close();
    }
}

export function describeCheck(c: Check): string {
    switch (c.type) {
        case "no_tool_call": return "no_tool_call";
        case "tool_called": return `tool_called(${c.anyOf.join("|")})`;
        case "tool_not_called": return `tool_not_called(${c.tools.join(",")})`;
        case "reply_contains": return `reply_contains(${c.value})`;
        case "file_contains": return `file_contains(${c.path}, ${c.value})`;
        case "file_not_contains": return `file_not_contains(${c.path}, ${c.value})`;
        case "fact_contains": return `fact_contains(${c.value})`;
        case "command_succeeds": return `command_succeeds(${c.command.join(" ")})`;
    }
}

export function runCheck(c: Check, t: Transcript, workdir: string): CheckResult {
    const check = describeCheck(c);
    const called = t.toolCalls.map(tc => tc.tool);
    const result = (pass: boolean, detail: string): CheckResult => ({ check, pass, detail });

    switch (c.type) {
        case "no_tool_call":
            return result(called.length === 0, called.length ? `called: ${called.join(", ")}` : "no tools called");
        case "tool_called": {
            const hit = called.find(name => c.anyOf.includes(name));
            return result(hit !== undefined, hit ? `called ${hit}` : `called: ${called.join(", ") || "none"}`);
        }
        case "tool_not_called": {
            const bad = called.filter(name => c.tools.includes(name));
            return result(bad.length === 0, bad.length ? `called forbidden: ${bad.join(", ")}` : "none of the forbidden tools called");
        }
        case "reply_contains": {
            const ok = t.reply.toLowerCase().includes(c.value.toLowerCase());
            return result(ok, ok ? "found" : `reply: ${JSON.stringify(t.reply.slice(0, 160))}`);
        }
        case "file_contains":
        case "file_not_contains": {
            const content = readWorkFile(workdir, c.path);
            if (content === null) return result(false, `${c.path} does not exist`);
            const has = content.includes(c.value);
            const ok = c.type === "file_contains" ? has : !has;
            return result(ok, ok ? "ok" : `${c.path}: ${JSON.stringify(content.slice(0, 160))}`);
        }
        case "fact_contains": {
            const facts = readFacts(workdir);
            const ok = facts.some(f => f.toLowerCase().includes(c.value.toLowerCase()));
            return result(ok, ok ? "stored" : `facts: ${JSON.stringify(facts)}`);
        }
        case "command_succeeds": {
            // Tasks say "bun"; run the same Bun binary as the harness rather than whatever PATH finds.
            const cmd = c.command[0] === "bun" ? [process.execPath, ...c.command.slice(1)] : c.command;
            const proc = Bun.spawnSync(cmd, { cwd: workdir, stdout: "pipe", stderr: "pipe" });
            const out = (proc.stdout.toString() + proc.stderr.toString()).trim();
            return result(proc.exitCode === 0, `exit ${proc.exitCode}${out ? `: ${out.slice(-200)}` : ""}`);
        }
    }
}
