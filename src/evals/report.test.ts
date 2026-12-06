import { test, expect } from "bun:test";
import { summarizeRun, computeGate, type TaskRecord, type TrialRecord } from "./report.ts";

function trial(pass: boolean, over: Partial<TrialRecord> = {}): TrialRecord {
    return {
        trial: 1, pass, checks: [], judge: null, reply: "", toolCalls: [], steps: 1, hit_iteration_limit: false,
        tokens: { prompt: 100, completion: 10 }, llm_calls: 1, cost_usd: 0.01, latency_ms: 1000, error: null,
        ...over,
    };
}

const tasks: TaskRecord[] = [
    { id: "r1", kind: "regression", prompt: "", trials: [trial(true), trial(true), trial(true)] },
    { id: "r2", kind: "regression", prompt: "", trials: [trial(true), trial(false), trial(true)] },
    {
        id: "c1", kind: "capability", prompt: "", trials: [
            trial(false, { judge: { score: 0.5, verdict: "partial", reason: "" }, latency_ms: 3000 }),
            trial(false, { judge: { score: null, verdict: "error", reason: "" }, cost_usd: null }),
            trial(false, { error: "timeout", latency_ms: null, steps: 0,
                toolCalls: [{ tool: "bash", args: {}, output: "Error executing tool: x", error: true }] }),
        ],
    },
];

test("per-task and group pass metrics at k=3", () => {
    const { perTask, summary } = summarizeRun(tasks, 3);
    expect(perTask.map(t => [t.id, t.pass_at_k, t.pass_hat_k])).toEqual([["r1", 1, 1], ["r2", 1, 0], ["c1", 0, 0]]);
    expect(summary.regression.pass_hat_k).toBe(0.5);
    expect(summary.regression.pass_at_k).toBe(1);
    expect(summary.capability.pass_rate).toBe(0);
    expect(summary.pass_rate).toBeCloseTo(5 / 9);
});

test("judge errors are counted, not averaged in", () => {
    const { summary, perTask } = summarizeRun(tasks, 3);
    expect(summary.judge).toEqual({ mean: 0.5, scored: 1, unknown: 0, errors: 1 });
    expect(perTask.find(t => t.id === "r1")!.judge_mean).toBeNull();
});

test("cost, latency, tool errors and harness errors", () => {
    const { summary } = summarizeRun(tasks, 3);
    expect(summary.unpriced_trials).toBe(1);
    expect(summary.cost_usd).toBeCloseTo(0.08);
    expect(summary.cost_per_task_usd).toBeCloseTo(0.08 / 3);
    expect(summary.latency_ms).toEqual({ p50: 1000, p95: 3000 });
    expect(summary.tool_error_rate).toBe(1);
    expect(summary.harness_errors).toBe(1);
    expect(summary.tokens).toEqual({ prompt: 900, completion: 90 });
});

test("gate uses regression pass^k against the threshold", () => {
    const { summary } = summarizeRun(tasks, 3);
    expect(computeGate(summary, 80)).toMatchObject({ value: 0.5, verdict: "fail" });
    expect(computeGate(summary, 50).verdict).toBe("pass");
    const onlyCap = summarizeRun([tasks[2]!], 3).summary;
    expect(computeGate(onlyCap, 80).verdict).toBe("n/a");
});
