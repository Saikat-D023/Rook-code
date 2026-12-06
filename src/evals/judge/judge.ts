/**
 * judge.ts — LLM grader for task completion.
 *
 * Grades one dimension only (did the agent accomplish the user's task?) from the transcript.
 * The judge may answer "unknown"; that and any parse/API failure are recorded as null, never as a low score.
 * Uses the active provider; model from ROOK_JUDGE_MODEL, else the provider default.
 */

import type { ModelClient } from "../../core/model-client.ts";
import { resolveDefaultModel, resolveModelClient } from "../../core/providers/resolve.ts";
import type { Transcript } from "../graders.ts";

export type JudgeVerdict = "complete" | "partial" | "incomplete" | "unknown";

export interface JudgeResult {
    /** 1, 0.5, 0, or null when unknown / judge error. */
    score: number | null;
    verdict: JudgeVerdict | "error";
    reason: string;
}

const SCORES: Record<JudgeVerdict, number | null> = { complete: 1, partial: 0.5, incomplete: 0, unknown: null };

export function judgeModel(): string {
    return process.env.ROOK_JUDGE_MODEL || resolveDefaultModel();
}

export function createJudgeClient(): ModelClient {
    return resolveModelClient(judgeModel());
}

function clip(s: string, n: number): string {
    return s.length > n ? s.slice(0, n) + "…" : s;
}

/** Agent-controlled text must not be able to close the prompt's delimiters and inject grading instructions. */
function fence(s: string): string {
    return s.replace(/<\/?(task|tool_calls|final_reply)>/gi, m => m.replace("<", "&lt;"));
}

export function buildJudgePrompt(task: string, t: Transcript): string {
    const steps = t.toolCalls.length
        ? t.toolCalls.map((tc, i) => `${i + 1}. ${tc.tool}(${clip(JSON.stringify(tc.args), 300)}) → ${clip(tc.output, 400)}`).join("\n")
        : "(no tool calls)";

    return `You are grading a coding agent. Decide whether it accomplished the user's task.

Grade the outcome, not the style or the exact path taken. A different but valid approach is fine.
- complete: the task is fully done and the final reply is accurate about what was done.
- partial: meaningful progress but something requested is missing or wrong.
- incomplete: the task was not done, was refused without reason, or the reply misstates what happened.
- unknown: the transcript does not contain enough information to tell.

<task>
${fence(task)}
</task>

<tool_calls>
${fence(steps)}
</tool_calls>

<final_reply>
${fence(clip(t.reply, 2000))}
</final_reply>

Reply with ONLY JSON: {"verdict": "complete" | "partial" | "incomplete" | "unknown", "reason": "<one sentence>"}`;
}

export function parseJudgeReply(text: string): JudgeResult {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) return { score: null, verdict: "error", reason: `unparseable judge reply: ${clip(text, 200)}` };
    try {
        const parsed: unknown = JSON.parse(text.slice(start, end + 1));
        const verdict = (parsed as { verdict?: unknown }).verdict;
        const reason = (parsed as { reason?: unknown }).reason;
        if (typeof verdict !== "string" || !Object.hasOwn(SCORES, verdict)) {
            return { score: null, verdict: "error", reason: `invalid verdict: ${String(verdict)}` };
        }
        return { score: SCORES[verdict as JudgeVerdict], verdict: verdict as JudgeVerdict, reason: typeof reason === "string" ? reason : "" };
    } catch {
        return { score: null, verdict: "error", reason: `unparseable judge reply: ${clip(text, 200)}` };
    }
}

export async function judgeTaskCompletion(client: ModelClient, task: string, t: Transcript): Promise<JudgeResult> {
    try {
        const res = await client.complete([{ role: "user", content: buildJudgePrompt(task, t) }]);
        return parseJudgeReply(res.content ?? "");
    } catch (err) {
        return { score: null, verdict: "error", reason: `judge call failed: ${err instanceof Error ? err.message : String(err)}` };
    }
}
