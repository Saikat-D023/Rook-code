/**
 * trial.ts — Runs ONE eval trial. Spawned by run.ts with cwd set to a fresh temp dir,
 * so .rook/ (memory, sessions) and the file tools are scoped to that dir, not the project.
 *
 * Input: ROOK_EVAL_PROMPT, ROOK_EVAL_MAX_ITERATIONS. Output: TrialOutput JSON written to ROOK_EVAL_OUT
 * (a file outside the workdir, so the agent can't see or tamper with it).
 */

import { Agent } from "../core/loop.ts";
import { AutoApprovePermissionGate } from "../core/permission-gate.ts";
import { ensureTauDir } from "../core/rook-dir.ts";

import type { TrialOutput } from "./trial-output.ts";
import * as fs from "node:fs";

const processStart = performance.now();

async function main() {
    const prompt = process.env.ROOK_EVAL_PROMPT;
    const outPath = process.env.ROOK_EVAL_OUT;
    if (!prompt || !outPath) throw new Error("ROOK_EVAL_PROMPT and ROOK_EVAL_OUT are required");

    ensureTauDir();
    const agent = new Agent({
        maxIterations: Number(process.env.ROOK_EVAL_MAX_ITERATIONS ?? 8),
        permissionGate: new AutoApprovePermissionGate(),
    });

    // Latency includes sandbox setup, so sandboxed and local runs compare end to end.
    const start = performance.now();
    let replyAt: number | null = null;
    // run.ts hard-kills at its timeout, which skips cleanup (no signal handlers on Windows). Give up a bit earlier,
    // counted from process start (sandbox setup included), so the finally below can close the sandbox instead of
    // leaking a container or billed cloud machine.
    const deadlineMs = Number(process.env.ROOK_EVAL_DEADLINE_MS ?? 0);
    let result: Awaited<ReturnType<Agent["processTurn"]>>;
    let closed: Awaited<ReturnType<Agent["shutdown"]>>;
    try {
        await agent.startExecution();
        const turn = agent.processTurn(prompt, {
            source: "cli",
            sessionId: "eval-trial",
            observer: (kind) => { if (kind === "turn_end") replyAt = performance.now(); },
        });
        result = deadlineMs > 0
            ? await Promise.race([turn, Bun.sleep(Math.max(0, processStart + deadlineMs - performance.now())).then((): never => { throw new Error(`trial deadline of ${deadlineMs} ms reached`); })])
            : await turn;
    } finally {
        closed = await agent.shutdown();
    }

    if (closed?.preservedWorktreePath) throw new Error(`sandbox commit failed; worktree kept at ${closed.preservedWorktreePath}`);
    const out: TrialOutput = {
        model: agent.getModel(),
        reply: result.reply,
        toolCalls: result.toolCalls,
        iterations: result.iterations,
        usage: result.usage,
        hitIterationLimit: result.hitIterationLimit,
        latency_ms: Math.round((replyAt ?? performance.now()) - start),
        sandboxBranch: closed?.changed ? closed.branch : null,
    };
    fs.writeFileSync(outPath, JSON.stringify(out));
}

if (import.meta.main) {
    main().then(() => process.exit(0), (err: unknown) => {
        console.error(err instanceof Error ? err.stack : String(err));
        process.exit(1);
    });
}
