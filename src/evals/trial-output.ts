/**
 * trial-output.ts — Turns a finished trial subprocess into its output or a harness error. Never throws.
 */

export interface TrialOutput {
    model: string;
    reply: string;
    toolCalls: { tool: string; args: unknown; output: string }[];
    iterations: number;
    usage: { prompt_tokens: number; completion_tokens: number; llm_calls: number };
    hitIterationLimit: boolean;
    /** Prompt in → final reply, excluding post-turn episode summary/consolidation. */
    latency_ms: number;
    /** Branch holding the trial's committed changes when tools ran in a sandbox (ADR 0004). */
    sandboxBranch: string | null;
}

export function parseTrialOutput(
    resultJson: string | null,
    exitCode: number | null,
    signal: string | null,
    log: string,
): { out: TrialOutput | null; error: string | null } {
    const tail = log.trim().slice(-500);
    if (signal) return { out: null, error: `killed by ${signal} (timeout?)${tail ? `: ${tail}` : ""}` };
    if (exitCode !== 0) return { out: null, error: `exit ${exitCode}${tail ? `: ${tail}` : ""}` };
    if (resultJson === null) return { out: null, error: `no trial output${tail ? `: ${tail}` : ""}` };

    let out: TrialOutput;
    try {
        out = JSON.parse(resultJson) as TrialOutput;
    } catch {
        return { out: null, error: `unparseable trial output: ${resultJson.slice(0, 200)}` };
    }
    if (!out.usage || out.usage.llm_calls === 0) {
        return { out: null, error: "agent made no model calls (graph route or provider failure?)" };
    }
    return { out, error: null };
}
