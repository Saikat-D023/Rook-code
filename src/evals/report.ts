/**
 * report.ts — Eval report shape and aggregation (pure).
 */

import type { CheckResult, TranscriptToolCall } from "./graders.ts";
import type { JudgeResult } from "./judge/judge.ts";
import { mean, passAtK, passHatK, percentile } from "./metrics.ts";

export interface TrialRecord {
    trial: number;
    /** All code-based checks passed. The judge never decides pass/fail. */
    pass: boolean;
    checks: CheckResult[];
    judge: JudgeResult | null;
    reply: string;
    toolCalls: (TranscriptToolCall & { error: boolean })[];
    steps: number;
    hit_iteration_limit: boolean;
    tokens: { prompt: number; completion: number };
    llm_calls: number;
    /** null when the model is missing from the rate card. */
    cost_usd: number | null;
    latency_ms: number | null;
    /** Harness failure (crash, timeout); the trial counts as failed. */
    error: string | null;
}

export interface TaskRecord {
    id: string;
    kind: "regression" | "capability";
    prompt: string;
    trials: TrialRecord[];
}

export interface TaskSummary {
    id: string;
    kind: "regression" | "capability";
    n: number;
    passes: number;
    pass_rate: number;
    pass_at_k: number;
    pass_hat_k: number;
    judge_mean: number | null;
}

export interface GroupSummary {
    tasks: number;
    pass_rate: number | null;
    pass_at_k: number | null;
    pass_hat_k: number | null;
}

export interface RunSummary {
    trials: number;
    pass_rate: number | null;
    regression: GroupSummary;
    capability: GroupSummary;
    judge: { mean: number | null; scored: number; unknown: number; errors: number };
    latency_ms: { p50: number | null; p95: number | null };
    tokens: { prompt: number; completion: number };
    cost_usd: number | null;
    cost_per_task_usd: number | null;
    unpriced_trials: number;
    mean_steps: number | null;
    mean_tool_calls: number | null;
    tool_error_rate: number | null;
    iteration_limit_rate: number | null;
    harness_errors: number;
}

export interface Gate {
    metric: "regression pass^k";
    threshold: number;
    value: number | null;
    verdict: "pass" | "fail" | "n/a";
}

export interface EvalReport {
    id: string;
    started_at: string;
    finished_at: string;
    model: string;
    judge_model: string | null;
    /** Sandcastle provider the trials' tools ran in; null for local execution. */
    sandbox: string | null;
    k: number;
    summary: RunSummary;
    gate: Gate;
    tasks: (TaskSummary & { trials: TrialRecord[] })[];
}

export function summarizeTask(t: TaskRecord, k: number): TaskSummary {
    const n = t.trials.length;
    const passes = t.trials.filter(tr => tr.pass).length;
    const kk = Math.min(k, n);
    return {
        id: t.id,
        kind: t.kind,
        n,
        passes,
        pass_rate: passes / n,
        pass_at_k: passAtK(n, passes, kk),
        pass_hat_k: passHatK(n, passes, kk),
        judge_mean: mean(t.trials.flatMap(tr => (tr.judge?.score != null ? [tr.judge.score] : []))),
    };
}

function group(tasks: TaskSummary[]): GroupSummary {
    return {
        tasks: tasks.length,
        pass_rate: mean(tasks.map(t => t.pass_rate)),
        pass_at_k: mean(tasks.map(t => t.pass_at_k)),
        pass_hat_k: mean(tasks.map(t => t.pass_hat_k)),
    };
}

export function summarizeRun(tasks: TaskRecord[], k: number): { summary: RunSummary; perTask: TaskSummary[] } {
    const perTask = tasks.map(t => summarizeTask(t, k));
    const trials = tasks.flatMap(t => t.trials);
    const judged = trials.map(t => t.judge).filter((j): j is JudgeResult => j !== null);
    const toolCalls = trials.flatMap(t => t.toolCalls);
    const priced = trials.filter(t => t.cost_usd !== null);
    const cost = priced.length ? priced.reduce((a, t) => a + (t.cost_usd ?? 0), 0) : null;
    const latencies = trials.flatMap(t => (t.latency_ms !== null ? [t.latency_ms] : []));
    const completed = trials.filter(t => t.error === null);

    return {
        perTask,
        summary: {
            trials: trials.length,
            pass_rate: mean(trials.map(t => (t.pass ? 1 : 0))),
            regression: group(perTask.filter(t => t.kind === "regression")),
            capability: group(perTask.filter(t => t.kind === "capability")),
            judge: {
                mean: mean(judged.flatMap(j => (j.score !== null ? [j.score] : []))),
                scored: judged.filter(j => j.score !== null).length,
                unknown: judged.filter(j => j.verdict === "unknown").length,
                errors: judged.filter(j => j.verdict === "error").length,
            },
            latency_ms: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
            tokens: {
                prompt: trials.reduce((a, t) => a + t.tokens.prompt, 0),
                completion: trials.reduce((a, t) => a + t.tokens.completion, 0),
            },
            cost_usd: cost,
            cost_per_task_usd: cost !== null && tasks.length ? cost / tasks.length : null,
            unpriced_trials: trials.length - priced.length,
            mean_steps: mean(completed.map(t => t.steps)),
            mean_tool_calls: mean(completed.map(t => t.toolCalls.length)),
            tool_error_rate: toolCalls.length ? toolCalls.filter(tc => tc.error).length / toolCalls.length : null,
            iteration_limit_rate: mean(completed.map(t => (t.hit_iteration_limit ? 1 : 0))),
            harness_errors: trials.length - completed.length,
        },
    };
}

/** Releases gate on regression pass^k: every regression task must pass consistently, not just once. */
export function computeGate(summary: RunSummary, thresholdPct: number): Gate {
    const value = summary.regression.pass_hat_k;
    return {
        metric: "regression pass^k",
        threshold: thresholdPct,
        value,
        verdict: value === null ? "n/a" : value * 100 >= thresholdPct ? "pass" : "fail",
    };
}
